import { err, ok, type Result } from "@/shared/result";
import { flattenTree, type CatalogApi, type PrintQuestion, type Unit } from "@/contexts/catalog";
import { expandHiddenUnits } from "../domain/hidden";
import { capIds, unitRank, WORKSHEET_LIMIT } from "../domain/worksheet";

/** 문제지가 쓰는 Catalog 의 부분 (포트) */
export type WorksheetCatalog = Pick<CatalogApi, "listUnits" | "unitTree" | "questionIds" | "printQuestionsByIds">;

export type Worksheet = {
  questions: PrintQuestion[];
  /** 상한 적용 전 문항 수 */
  total: number;
  truncated: boolean;
  /** 단원 id → 제목 */
  units: Unit[];
};

/**
 * 고른 단원(하위 포함)의 일반 문항(개념 확인 제외). 단원을 안 골랐으면 과목 전체(단원 있는 문항).
 * 단원 트리 순서로 늘어놓고 상한(300)을 넘으면 앞에서부터 자른다. 읽기 권한은 catalog 의 RLS 가 정한다.
 */
export async function buildWorksheet(catalog: WorksheetCatalog, input: { subjectId: string; unitIds: string[]; limit?: number; /** 내가 숨긴 단원 id (하위 포함해서 뺀다, D-053) */ hiddenUnitIds?: string[] }): Promise<Result<Worksheet>> {
  try {
    const [units, tree] = await Promise.all([catalog.listUnits(input.subjectId), catalog.unitTree(input.subjectId)]);
    const order = flattenTree(tree).map((u) => u.id);
    const known = new Set(order);
    const picked = new Set(input.unitIds.filter((id) => known.has(id)));
    // 고른 단원과 그 하위를 트리 앞위 순서로 펼친다. 상한(300)은 이 순서에서 앞부터 자르므로 순서를 여기서 정한다.
    // 단원을 골랐는데 모두 이 과목 것이 아니면 빈 문제지 (다른 과목 단원 id 를 과목 전체로 오해하지 않는다)
    const parentOf = new Map(units.map((u) => [u.id, u.parentId]));
    const inPicked = (id: string | null): boolean => (id === null ? false : picked.has(id) || inPicked(parentOf.get(id) ?? null));
    const roots = input.unitIds.length === 0 ? order : order.filter((id) => inPicked(id));
    let ids = roots.length === 0 ? [] : await catalog.questionIds({ kind: "units", subjectId: input.subjectId, unitIds: roots });
    const gone = expandHiddenUnits(units, input.hiddenUnitIds ?? []);
    if (gone.size && ids.length) {
      const drop = new Set(await catalog.questionIds({ kind: "units", subjectId: input.subjectId, unitIds: [...gone] }));
      ids = ids.filter((id) => !drop.has(id));
    }
    const capped = capIds(ids, input.limit ?? WORKSHEET_LIMIT);
    const rows = await catalog.printQuestionsByIds(capped.ids);
    const rank = unitRank(order);
    const sorted = rows.map((q, i) => ({ q, i })).sort((a, b) => rank(a.q.unitId) - rank(b.q.unitId) || a.i - b.i).map((x) => x.q);
    return ok({ questions: sorted, total: capped.total, truncated: capped.truncated, units: gone.size ? units.filter((u) => !gone.has(u.id)) : units });
  } catch {
    return err("문제지를 불러오지 못했습니다.");
  }
}
