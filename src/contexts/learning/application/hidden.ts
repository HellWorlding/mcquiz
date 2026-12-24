import { err, ok, type Result } from "@/shared/result";
import { expandHiddenUnits, groupHidden, isHiddenKind, isUuid, type HiddenItem, type HiddenKind, type HiddenSets } from "../domain/hidden";
import type { LearningDeps } from "./ports";

const LOGIN = "로그인이 필요합니다.";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 내가 숨긴 항목 (최근 순). 게스트는 빈 목록 */
export async function listHidden(deps: LearningDeps): Promise<Result<HiddenItem[]>> {
  if (!deps.user) return ok([]);
  try {
    return ok(await deps.hidden.list(deps.user.id));
  } catch (e) {
    return err(msg(e));
  }
}

/** 종류별 숨긴 id. 게스트·조회 실패는 빈 값(화면을 깨뜨리지 않고 숨김만 적용되지 않는다) */
export async function hiddenSets(deps: LearningDeps): Promise<HiddenSets> {
  const r = await listHidden(deps);
  if (!r.ok) console.error("[learning] 숨긴 항목 조회 실패:", r.error);
  return groupHidden(r.ok ? r.data : []);
}

export type HiddenInput = { kind: HiddenKind; targetId: string };

function check(input: HiddenInput): Result<HiddenInput> {
  if (!isHiddenKind(input?.kind) || !isUuid(input?.targetId)) return err("숨길 항목이 올바르지 않습니다.");
  return ok(input);
}

/** 숨기기 (같은 항목을 또 숨겨도 그대로 성공). 기록·저장함은 건드리지 않는다 */
export async function hideItem(deps: LearningDeps, input: HiddenInput): Promise<Result<void>> {
  if (!deps.user) return err(LOGIN);
  const v = check(input);
  if (!v.ok) return v;
  try {
    await deps.hidden.add(deps.user.id, input.kind, input.targetId, deps.clock.now());
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

/** 다시 보이기 (숨기지 않은 항목이어도 성공) */
export async function unhideItem(deps: LearningDeps, input: HiddenInput): Promise<Result<void>> {
  if (!deps.user) return err(LOGIN);
  const v = check(input);
  if (!v.ok) return v;
  try {
    await deps.hidden.remove(deps.user.id, input.kind, input.targetId);
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

/** 이 과목에서 숨긴 단원 id (하위 단원 포함). 숨긴 단원이 없으면 단원 목록을 읽지 않는다 */
export async function hiddenUnitIdsFor(deps: LearningDeps, subjectId: string): Promise<string[]> {
  const { unitIds } = await hiddenSets(deps);
  if (unitIds.length === 0) return [];
  const units = await deps.catalog.listUnits(subjectId);
  return [...expandHiddenUnits(units.map((u) => ({ id: u.id, parentId: u.parent_id })), unitIds)];
}
