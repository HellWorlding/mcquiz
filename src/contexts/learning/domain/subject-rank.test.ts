import { describe, expect, it } from "vitest";
import { rankSubjectsByActivity } from "./subject-rank";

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
