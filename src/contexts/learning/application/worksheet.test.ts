import { describe, expect, it } from "vitest";
import type { PrintQuestion, Unit } from "@/contexts/catalog";
import { buildTree } from "@/contexts/catalog";
import { buildWorksheet, type WorksheetCatalog } from "./worksheet";

const unit = (id: string, parentId: string | null, sort: number): Unit => ({ id, subjectId: "S", parentId, no: null, title: `단원 ${id}`, sort, priority: null });
const UNITS = [unit("u1", null, 1), unit("u1a", "u1", 1), unit("u2", null, 2)];
const pq = (id: string, unitId: string | null): PrintQuestion => ({ id, unitId, prompt: `질문 ${id}`, format: "markdown", choices: [], correctChoice: 1, explanation: null });
// 문항: 저장 순서(세트 순)가 단원 순서와 다르게 섞여 있다
const ROWS: PrintQuestion[] = [pq("q1", "u2"), pq("q2", "u1a"), pq("q3", "u1"), pq("q4", null)];

function fake(rows = ROWS): WorksheetCatalog {
  const subtree = (roots: string[]) => UNITS.filter((u) => roots.includes(u.id) || (u.parentId && roots.includes(u.parentId))).map((u) => u.id);
  return {
    listUnits: async () => UNITS,
    unitTree: async () => buildTree(UNITS),
    questionIds: async (scope) => {
      if (scope.kind !== "units") return [];
      const all = subtree(scope.unitIds);
      // 실제 questionIds 처럼 호출자가 준 단원 순서를 따른다 (같은 단원 안은 저장 순서)
      const rank = (u: string | null) => scope.unitIds.indexOf(u ?? "");
      return rows.filter((r) => r.unitId && all.includes(r.unitId)).sort((a, b) => rank(a.unitId) - rank(b.unitId)).map((r) => r.id);
    },
    printQuestionsByIds: async (ids) => ids.map((id) => rows.find((r) => r.id === id)!),
  };
}

describe("buildWorksheet", () => {
  it("단원을 안 골랐으면 과목 전체(단원 있는 문항), 단원 트리 순서", async () => {
    const r = await buildWorksheet(fake(), { subjectId: "S", unitIds: [] });
    expect(r.ok && r.data.questions.map((q) => q.id)).toEqual(["q3", "q2", "q1"]);
    expect(r.ok && r.data).toMatchObject({ total: 3, truncated: false });
  });
  it("고른 단원은 하위 단원을 포함한다", async () => {
    const r = await buildWorksheet(fake(), { subjectId: "S", unitIds: ["u1"] });
    expect(r.ok && r.data.questions.map((q) => q.id)).toEqual(["q3", "q2"]);
  });
  it("숨긴 단원(하위 포함)은 과목 전체·고른 단원 모두에서 빠진다 (D-053)", async () => {
    const all = await buildWorksheet(fake(), { subjectId: "S", unitIds: [], hiddenUnitIds: ["u1"] });
    expect(all.ok && all.data.questions.map((q) => q.id)).toEqual(["q1"]);
    expect(all.ok && all.data.units.map((u) => u.id)).toEqual(["u2"]);
    const part = await buildWorksheet(fake(), { subjectId: "S", unitIds: ["u1"], hiddenUnitIds: ["u1a"] });
    expect(part.ok && part.data.questions.map((q) => q.id)).toEqual(["q3"]);
  });
  it("이 과목 것이 아닌 단원 id 만 고르면 빈 문제지 (과목 전체가 아님)", async () => {
    const r = await buildWorksheet(fake(), { subjectId: "S", unitIds: ["other"] });
    expect(r.ok && r.data.questions).toEqual([]);
  });
  it("상한을 넘으면 앞에서부터 자르고 truncated 로 알린다", async () => {
    const r = await buildWorksheet(fake(), { subjectId: "S", unitIds: [], limit: 2 });
    expect(r.ok && r.data).toMatchObject({ total: 3, truncated: true });
    expect(r.ok && r.data.questions).toHaveLength(2);
  });
  it("상한은 단원 트리 순서로 늘어놓은 뒤 적용한다 (저장 순서가 단원 순서와 달라도 앞 단원이 남는다)", async () => {
    const r = await buildWorksheet(fake(), { subjectId: "S", unitIds: [], limit: 2 });
    // 저장 순서는 q1(u2) 가 맨 앞이지만, 트리 순서 u1 → u1a → u2 의 앞 두 문항이 남는다
    expect(r.ok && r.data.questions.map((q) => q.id)).toEqual(["q3", "q2"]);
  });
  it("읽기 실패는 예외가 아니라 err", async () => {
    const c = fake();
    c.listUnits = async () => {
      throw new Error("boom");
    };
    expect((await buildWorksheet(c, { subjectId: "S", unitIds: [] })).ok).toBe(false);
  });
});
