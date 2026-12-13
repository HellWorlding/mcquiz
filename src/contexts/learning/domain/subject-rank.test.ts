import { describe, expect, it } from "vitest";
import { rankSubjectsByActivity, solvedSubjectsOnly } from "./subject-rank";

const s = (id: string, createdAt: string) => ({ id, createdAt });

describe("rankSubjectsByActivity", () => {
  it("최근 활동이 약점 수보다 우선한다", () => {
    const r = rankSubjectsByActivity([s("a", "2026-01-01"), s("b", "2026-01-02")], [
      { subjectId: "a", weakCount: 50, lastAt: "2026-11-01T00:00:00Z" },
      { subjectId: "b", weakCount: 0, lastAt: "2026-12-01T00:00:00Z" },
    ]);
    expect(r.map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("활동이 없거나 lastAt 이 null 이면 뒤로 간다", () => {
    const r = rankSubjectsByActivity([s("a", "2026-01-01"), s("b", "2026-01-02"), s("c", "2026-01-03")], [
      { subjectId: "a", weakCount: 9, lastAt: null },
      { subjectId: "c", weakCount: 0, lastAt: "2026-12-01T00:00:00Z" },
    ]);
    expect(r.map((x) => x.id)).toEqual(["c", "a", "b"]);
  });
  it("lastAt 이 같으면 약점 수, 그것도 같으면 만든 순", () => {
    const t = "2026-12-01T00:00:00Z";
    const r = rankSubjectsByActivity([s("a", "2026-01-02"), s("b", "2026-01-01"), s("c", "2026-01-03")], [
      { subjectId: "a", weakCount: 1, lastAt: t },
      { subjectId: "b", weakCount: 1, lastAt: t },
      { subjectId: "c", weakCount: 5, lastAt: t },
    ]);
    expect(r.map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
  it("입력 배열을 바꾸지 않는다", () => {
    const input = [s("a", "2026-01-01"), s("b", "2026-01-02")];
    rankSubjectsByActivity(input, [{ subjectId: "b", weakCount: 0, lastAt: "2026-12-01T00:00:00Z" }]);
    expect(input.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("solvedSubjectsOnly", () => {
  const subs = [s("a", "2026-01-01"), s("b", "2026-01-02"), s("c", "2026-01-03"), s("d", "2026-01-04")];
  it("풀이 기록이 있는 과목만 남기고 순서는 그대로 둔다", () => {
    const r = solvedSubjectsOnly(subs, [
      { subjectId: "c", attemptCount: 3, weakCount: 0 },
      { subjectId: "a", attemptCount: 1, weakCount: 1 },
    ]);
    expect(r.map((x) => x.id)).toEqual(["a", "c"]);
  });
  it("풀이는 없어도 직접 저장한 문항이 있으면 남긴다", () => {
    const r = solvedSubjectsOnly(subs, [{ subjectId: "b", attemptCount: 0, weakCount: 2 }]);
    expect(r.map((x) => x.id)).toEqual(["b"]);
  });
  it("활동 행이 있어도 풀이·저장이 0이면(응시만 시작) 뺀다", () => {
    const r = solvedSubjectsOnly(subs, [{ subjectId: "d", attemptCount: 0, weakCount: 0 }]);
    expect(r).toEqual([]);
  });
  it("활동이 없으면 빈 목록, 입력은 바꾸지 않는다", () => {
    expect(solvedSubjectsOnly(subs, [])).toEqual([]);
    expect(subs.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });
});
