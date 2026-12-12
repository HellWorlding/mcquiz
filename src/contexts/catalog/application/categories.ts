import { groupModeOverview, type Category, type ModeOverview } from "../domain/category";
import { publicOnly } from "./guards";
import type { CatalogDeps } from "./ports";

/**
 * 홈·모드 목록용 읽기 모델. DB 를 한 번만 묻는다 (과목마다 따로 묻지 않는다).
 * 로그인 사용자는 RLS 가, 게스트는 공개 과목만 돌려주는 SQL 함수가 거른다. 여기서는 묶기만 한다.
 */
export async function modeOverview(deps: CatalogDeps): Promise<ModeOverview> {
  return groupModeOverview(await deps.categories.overview(publicOnly(deps)));
}

/** 볼 수 있는 대분류 (읽을 수 있는 과목이 든 것만, 관리자는 전부). 게스트는 표를 읽을 수 없어 빈 목록 */
export async function listCategories(deps: CatalogDeps): Promise<Category[]> {
  if (!deps.user) return [];
  return deps.categories.list();
}
