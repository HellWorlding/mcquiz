import type { Result } from "@/shared/result";
import type { Unit } from "../domain/types";
import { normalizeUnitTitle, walkUnitPath } from "../domain/import/targets";
import { attempt, requireAdmin } from "./guards";
import { ensureUnitPath } from "./import";
import type { CatalogDeps } from "./ports";

export type UnitPathPlan = {
  path: string[];
  /** 경로가 전부 이미 있으면 마지막 단원 id, 아니면 null */
  unitId: string | null;
  /** 새로 만들어질 단원 제목들 (위에서부터). 앞선 경로가 만들 것은 이미 있는 것으로 본다 */
  missing: string[];
};

/** 단원 경로가 기존 단원과 맞는지 본다. 아무것도 만들지 않는다 (읽기 전용, 권한은 단원 조회 RLS) */
export async function planUnitPaths(deps: CatalogDeps, subjectId: string, paths: string[][]): Promise<Result<UnitPathPlan[]>> {
  return attempt(async () => {
    const units: Unit[] = [...(await deps.units.list(subjectId))];
    return paths.map((path, i) => {
      const titles = path.map(normalizeUnitTitle).filter(Boolean);
      const walked = walkUnitPath(units, subjectId, titles);
      let parentId = walked.parentId;
      // 앞 경로가 만들 단원은 뒤 경로가 공유한다 (같은 문서 안의 중복·공통 상위)
      walked.missing.forEach((title, k) => {
        const u: Unit = { id: `plan:${i}:${k}`, subjectId, parentId, no: null, title, sort: 0, priority: null };
        units.push(u);
        parentId = u.id;
      });
      return { path: titles, unitId: titles.length && walked.missing.length === 0 ? parentId : null, missing: walked.missing };
    });
  });
}

/**
 * 경로마다 없는 단원만 위에서부터 만든다 (관리자). 있으면 그대로 두므로 같은 입력을 다시 보내도 결과가 같다.
 * 순서(sort)는 ensureUnitPath 규칙(번호가 있으면 번호, 아니면 형제 max+1)이라 보낸 순서를 따른다.
 */
export async function ensureUnitPaths(deps: CatalogDeps, subjectId: string, paths: string[][]): Promise<Result<{ created: number; existing: number }>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  return attempt(async () => {
    const units: Unit[] = [...(await deps.units.list(subjectId))];
    let created = 0;
    let existing = 0;
    for (const path of paths) {
      const missing = walkUnitPath(units, subjectId, path).missing.length;
      await ensureUnitPath(deps, subjectId, path, units);
      if (missing) created += missing;
      else existing += 1;
    }
    return { created, existing };
  });
}
