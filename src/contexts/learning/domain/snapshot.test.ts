import { describe, expect, it } from "vitest";
import { acceptAddressSnapshot, keysToPrune, listHashOf, parseSnapshot, savedAtOf, snapshotKey, SNAPSHOT_PREFIX, type QuizSnapshot } from "./snapshot";

const ids = ["q1", "q2", "q3"];
const snap = (over: Partial<QuizSnapshot> = {}): QuizSnapshot => ({
  v: 1,
  savedAt: 1000,
  listHash: listHashOf(ids),
  sessionId: null,
  idx: 2,
  answers: { q1: { selectedOrds: [1], isCorrect: true, confused: false, attemptId: "a1" }, q2: { selectedOrds: [3], isCorrect: false, confused: true, attemptId: null } },
  elapsed: { q1: 12, q2: 30, q3: 4 },
  dismissed: ["q2"],
  finished: false,
  salt: 4242,
  struck: ["q3:2", "q3:4"],
  ...over,
});

describe("D-021 풀이 스냅샷", () => {
  it("키: 세션이 있으면 세션 기준, 없으면 퀴즈키 기준 + 목록 해시", () => {
    expect(snapshotKey({ sessionId: null, quizKey: "abc" }, ids)).toBe(`${SNAPSHOT_PREFIX}k-abc.${listHashOf(ids)}`);
    expect(snapshotKey({ sessionId: "S1", quizKey: "abc" }, ids)).toBe(`${SNAPSHOT_PREFIX}s-S1.${listHashOf(ids)}`);
  });

  it("목록 해시: 순서·개수가 다르면 다르다", () => {
    expect(listHashOf(ids)).toBe(listHashOf(["q1", "q2", "q3"]));
    expect(listHashOf(ids)).not.toBe(listHashOf(["q2", "q1", "q3"]));
    expect(listHashOf(ids)).not.toBe(listHashOf(["q1", "q2"]));
  });

  it("직렬화 → 복원: 같은 값 (seed·답·시간·빼기·결과 화면)", () => {
    expect(parseSnapshot(JSON.stringify(snap({ finished: true })), listHashOf(ids), ids.length)).toEqual(snap({ finished: true }));
  });

  it("보내지 못한 풀이 기록과 답의 기록 키도 복원한다 (새로고침 뒤 다시 보내기)", () => {
    const unsent = [{ key: "k1", userId: "u1", questionId: "q2", selectedOrds: [3], confused: true, elapsedSec: 30 }];
    const withUnsent = snap({ unsent, answers: { q2: { selectedOrds: [3], isCorrect: false, confused: true, attemptId: null, recordKey: "k1" } } });
    expect(parseSnapshot(JSON.stringify(withUnsent), listHashOf(ids), ids.length)).toEqual(withUnsent);
    // 옛 스냅샷(줄 없음)은 그대로
    expect(parseSnapshot(JSON.stringify(snap()), listHashOf(ids), ids.length)?.unsent).toBeUndefined();
  });

  it("목록 해시가 다르면 복구하지 않는다", () => {
    const raw = JSON.stringify(snap());
    expect(parseSnapshot(raw, listHashOf(["q1", "q2"]), 2)).toBeNull();
  });

  it("깨진 값·다른 버전·모양 틀림은 null", () => {
    const h = listHashOf(ids);
    expect(parseSnapshot(null, h, 3)).toBeNull();
    expect(parseSnapshot("{", h, 3)).toBeNull();
    expect(parseSnapshot(JSON.stringify({ ...snap(), v: 2 }), h, 3)).toBeNull();
    expect(parseSnapshot(JSON.stringify({ ...snap(), idx: "2" }), h, 3)).toBeNull();
    expect(parseSnapshot(JSON.stringify({ ...snap(), answers: [] }), h, 3)).toBeNull();
  });

  it("지운 선지(struck)도 왕복, 없으면 빈 배열, savedAtOf 는 깨진 값에 0", () => {
    const r = parseSnapshot(JSON.stringify(snap()), listHashOf(ids), ids.length);
    expect(r?.struck).toEqual(["q3:2", "q3:4"]);
    const legacy = JSON.parse(JSON.stringify(snap())) as Record<string, unknown>;
    delete legacy.struck;
    expect(parseSnapshot(JSON.stringify(legacy), listHashOf(ids), ids.length)?.struck).toEqual([]);
    expect(savedAtOf(JSON.stringify(snap({ savedAt: 77 })))).toBe(77);
    expect(savedAtOf("{bad")).toBe(0);
    expect(savedAtOf(null)).toBe(0);
  });

  it("위치는 문항 수 안으로 자른다", () => {
    expect(parseSnapshot(JSON.stringify(snap({ idx: 99 })), listHashOf(ids), 3)?.idx).toBe(2);
    expect(parseSnapshot(JSON.stringify(snap({ idx: -3 })), listHashOf(ids), 3)?.idx).toBe(0);
  });

  it("오래된 것부터 정리: 최대 5개", () => {
    const entries = [5, 1, 4, 2, 6, 3, 7].map((t) => ({ key: `k${t}`, savedAt: t }));
    expect(keysToPrune(entries, 5)).toEqual(["k1", "k2"]);
    expect(keysToPrune(entries.slice(0, 5), 5)).toEqual([]);
  });
});

describe("D-026 주소 키 스냅샷 쓰기 여부", () => {
  it("세션이 없는 스냅샷은 seed 와 상관없이 쓴다 (예전 동작)", () => {
    const x = snap({ sessionId: null, salt: 5 });
    expect(acceptAddressSnapshot(x, 5)).toBe(x);
    expect(acceptAddressSnapshot(x, 6)).toBe(x);
    expect(acceptAddressSnapshot(null, 5)).toBeNull();
  });
  it("세션 사본은 같은 seed 로 다시 열었을 때만 (seed 없이 새로 시작하면 끼어들지 않는다)", () => {
    const x = snap({ sessionId: "S1", salt: 5 });
    expect(acceptAddressSnapshot(x, 5)).toBe(x);
    expect(acceptAddressSnapshot(x, 6)).toBeNull();
  });
  it("옛 모양(selectedOrd 하나) 스냅샷도 고른 선지 목록으로 읽는다", () => {
    const old = { ...snap(), answers: { q1: { selectedOrd: 2, isCorrect: false, confused: false, attemptId: null }, q2: { selectedOrd: null, isCorrect: null, confused: true, attemptId: null } } };
    expect(parseSnapshot(JSON.stringify(old), listHashOf(ids), ids.length)?.answers).toEqual({
      q1: { selectedOrds: [2], isCorrect: false, confused: false, attemptId: null },
      q2: { selectedOrds: [], isCorrect: null, confused: true, attemptId: null },
    });
  });
});
