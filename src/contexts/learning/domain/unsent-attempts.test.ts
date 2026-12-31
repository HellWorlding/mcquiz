import { describe, expect, it } from "vitest";
import { OTHER_USER_ATTEMPT, confusedSync, dropUnsent, isFinalRecordError, parseUnsent, pruneRecordKeys, queueUnsent, setUnsentConfused, type UnsentAttempt } from "./unsent-attempts";

const rec = (key: string, over: Partial<UnsentAttempt> = {}): UnsentAttempt => ({ key, userId: "u1", questionId: "q1", selectedOrds: [3], confused: false, elapsedSec: 12, ...over });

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
    const raw = [rec("k1"), { ...rec("k1"), confused: true }, { key: "", questionId: "q", selectedOrds: [] }, { key: "k3", userId: "u1", questionId: "q3", selectedOrds: [1, "2", 1.5], elapsedSec: -1 }, { key: "old", questionId: "q4", selectedOrds: [1] }, null, "x"];
    // 사용자 id 없는 옛 줄(old)은 버린다
    expect(parseUnsent(raw)).toEqual([rec("k1"), { key: "k3", userId: "u1", questionId: "q3", selectedOrds: [1], confused: false, elapsedSec: null }]);
    expect(parseUnsent(undefined)).toEqual([]);
    expect(parseUnsent({})).toEqual([]);
  });

  it("입력·대상 오류만 final (다시 보내도 같은 결과)", () => {
    for (const e of ["고른 선지가 올바르지 않습니다.", "입력이 올바르지 않습니다.", "invalid_choice", "question_not_found", OTHER_USER_ATTEMPT, 'invalid input syntax for type uuid: "x"']) expect(isFinalRecordError(e)).toBe(true);
    for (const e of ["not_authenticated", "fetch failed", "canceling statement due to statement timeout"]) expect(isFinalRecordError(e)).toBe(false);
  });
});

describe("헷갈림 동기화 방법 (2026-12-29 사건: 답 기록이 실패한 뒤 헷갈림이 고른 선지 없이 새 기록을 남김)", () => {
  it("이 화면에서 보낸 자기 기록이 들어가지 못했으면 고른 선지로 기록한다 (선지 없는 기록 금지)", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: null, recordKey: "lost" }, [])).toEqual({ kind: "record", selectedOrds: [3] });
  });

  it("이어 풀기로 되살린 답(기록 키 없음)은 예전처럼 헷갈림만 — 채점 기록을 겹쳐 남기지 않는다", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: null }, [])).toEqual({ kind: "record", selectedOrds: [] });
  });

  it("보내지 못한 자기 기록이 줄에 있으면 그 기록의 헷갈림을 바꾼다 (새 기록 없음)", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: null, recordKey: "k1" }, [rec("k1")])).toEqual({ kind: "queued", key: "k1" });
    // 헷갈림만 먼저 눌러 둔 옛 기록(attemptId)이 있어도, 응답을 못 받은 새 채점 기록이 우선
    expect(confusedSync({ selectedOrds: [3], attemptId: "old", recordKey: "k1" }, [rec("k1")])).toEqual({ kind: "queued", key: "k1" });
  });

  it("서버 기록이 있으면 그 기록의 헷갈림만 바꾼다", () => {
    expect(confusedSync({ selectedOrds: [3], attemptId: "a1" }, [])).toEqual({ kind: "set", attemptId: "a1" });
    expect(confusedSync({ selectedOrds: [3], attemptId: "a1", recordKey: "gone" }, [rec("k1")])).toEqual({ kind: "set", attemptId: "a1" });
  });

  it("응답 전에 새로고침해 줄에 없는 기록 키는 복원 때 지운다 → 헷갈림은 선지 없는 기록 (이중 채점 방지)", () => {
    const restored = { q1: { selectedOrds: [3], attemptId: null, recordKey: "inflight" }, q2: { selectedOrds: [1], attemptId: null, recordKey: "k1" } };
    const answers = pruneRecordKeys(restored, [rec("k1", { questionId: "q2" })]);
    expect(answers).toEqual({ q1: { selectedOrds: [3], attemptId: null }, q2: restored.q2 });
    expect(confusedSync(answers.q1, [rec("k1", { questionId: "q2" })])).toEqual({ kind: "record", selectedOrds: [] });
    expect(confusedSync(answers.q2, [rec("k1", { questionId: "q2" })])).toEqual({ kind: "queued", key: "k1" });
  });

  it("답도 기록도 없으면 헷갈림만 누른 기록 (예전 동작)", () => {
    expect(confusedSync(undefined, [])).toEqual({ kind: "record", selectedOrds: [] });
    expect(confusedSync({ selectedOrds: [], attemptId: null }, [])).toEqual({ kind: "record", selectedOrds: [] });
  });
});
