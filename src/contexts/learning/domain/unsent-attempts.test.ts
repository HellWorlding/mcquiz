import { describe, expect, it } from "vitest";
import { afterFailedSend, confusedSync, dropUnsent, isFinalRecordError, MAX_SEND_TRIES, parseUnsent, queueUnsent, setUnsentConfused, type UnsentAttempt } from "./unsent-attempts";

const rec = (key: string, over: Partial<UnsentAttempt> = {}): UnsentAttempt => ({ key, questionId: "q1", selectedOrds: [3], confused: false, elapsedSec: 12, tries: 0, ...over });

describe("보내지 못한 풀이 기록 줄", () => {
  it("넣기: 새 키는 뒤에, 같은 키는 그 자리를 바꾼다 (같은 기록이 두 줄이 되지 않는다)", () => {
    const one = queueUnsent([], rec("k1"));
    const two = queueUnsent(one, rec("k2", { questionId: "q2" }));
    expect(two.map((x) => x.key)).toEqual(["k1", "k2"]);
    const again = queueUnsent(two, rec("k1", { confused: true }));
    expect(again.map((x) => x.key)).toEqual(["k1", "k2"]);
    expect(again[0].confused).toBe(true);
  });

  it("지우기·헷갈림 바꾸기는 그 키만", () => {
    const list = [rec("k1"), rec("k2", { questionId: "q2" })];
    expect(dropUnsent(list, "k1")).toEqual([rec("k2", { questionId: "q2" })]);
    expect(setUnsentConfused(list, "k2", true)).toEqual([rec("k1"), rec("k2", { questionId: "q2", confused: true })]);
    expect(list[1].confused).toBe(false);
  });

  it("스냅샷 읽기: 모양이 틀린 항목은 버리고 같은 키는 처음 것만", () => {
    const raw = [rec("k1"), { ...rec("k1"), confused: true }, { key: "", questionId: "q", selectedOrds: [] }, { key: "k3", questionId: "q3", selectedOrds: [1, "2", 1.5], elapsedSec: -1, tries: -2 }, null, "x"];
    expect(parseUnsent(raw)).toEqual([rec("k1"), { key: "k3", questionId: "q3", selectedOrds: [1], confused: false, elapsedSec: null, tries: 0 }]);
    expect(parseUnsent([rec("k4", { tries: 3 })])[0].tries).toBe(3);
    expect(parseUnsent(undefined)).toEqual([]);
    expect(parseUnsent({})).toEqual([]);
  });
});

describe("헷갈림 동기화 방법 (2026-12-29 사건: 답 기록이 실패한 뒤 헷갈림이 고른 선지 없이 새 기록을 남김)", () => {
  it("답을 골랐는데 서버 기록이 없으면 고른 선지로 기록한다 (선지 없는 기록 금지)", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: null }, [])).toEqual({ kind: "record", selectedOrds: [3] });
  });

  it("보내지 못한 자기 기록이 줄에 있으면 그 기록의 헷갈림을 바꾼다 (새 기록 없음)", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: null, recordKey: "k1" }, [rec("k1")])).toEqual({ kind: "queued", key: "k1" });
    // 헷갈림만 먼저 눌러 둔 옛 기록(attemptId)이 있어도, 응답을 못 받은 새 채점 기록이 우선
    expect(confusedSync({ selectedOrds: [3], attemptId: "old", recordKey: "k1" }, [rec("k1")])).toEqual({ kind: "queued", key: "k1" });
  });

  it("서버 기록이 있으면 그 기록의 헷갈림만 바꾼다", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: "a1" }, [])).toEqual({ kind: "set", attemptId: "a1" });
    // 기록 키가 줄에 없으면(이미 보냄) 서버 기록으로
    expect(confusedSync({ selectedOrds: [3], attemptId: "a1", recordKey: "gone" }, [rec("k1")])).toEqual({ kind: "set", attemptId: "a1" });
  });

  it("답도 기록도 없으면 헷갈림만 누른 기록 (예전 동작)", () => {
    expect(confusedSync(undefined, [])).toEqual({ kind: "record", selectedOrds: [] });
    expect(confusedSync({ selectedOrds: [], attemptId: null }, [])).toEqual({ kind: "record", selectedOrds: [] });
  });
});

describe("실패한 보내기 뒤 (팀장 결정: 입력·대상 오류는 버리고, 예외는 기록당 최대 5회)", () => {
  it("입력·대상 오류는 다시 보내도 같으니 final", () => {
    for (const e of ["고른 선지가 올바르지 않습니다.", "입력이 올바르지 않습니다.", "invalid_choice", "question_not_found", 'invalid input syntax for type uuid: "x"']) expect(isFinalRecordError(e)).toBe(true);
    for (const e of ["not_authenticated", "fetch failed", "canceling statement due to statement timeout"]) expect(isFinalRecordError(e)).toBe(false);
  });

  it("final: 줄에서 버리고 안내 없음", () => {
    expect(afterFailedSend([rec("k1"), rec("k2")], rec("k1"), "final")).toEqual({ list: [rec("k2")], notice: false, gaveUp: false });
    expect(afterFailedSend([], rec("k1"), "final")).toEqual({ list: [], notice: false, gaveUp: false });
  });

  it("retry: 횟수를 올려 줄에 두고 안내. 줄의 횟수를 따른다", () => {
    expect(afterFailedSend([], rec("k1"), "retry")).toEqual({ list: [rec("k1", { tries: 1 })], notice: true, gaveUp: false });
    expect(afterFailedSend([rec("k1", { tries: 2 })], rec("k1"), "retry")).toEqual({ list: [rec("k1", { tries: 3 })], notice: true, gaveUp: false });
  });

  it(`retry 가 ${MAX_SEND_TRIES}번째면 버리고 안내는 남긴다`, () => {
    let list: UnsentAttempt[] = [];
    for (let i = 1; i < MAX_SEND_TRIES; i++) {
      const r = afterFailedSend(list, rec("k1"), "retry");
      expect(r.gaveUp).toBe(false);
      list = r.list;
    }
    expect(list).toEqual([rec("k1", { tries: MAX_SEND_TRIES - 1 })]);
    expect(afterFailedSend(list, rec("k1"), "retry")).toEqual({ list: [], notice: true, gaveUp: true });
  });
});
