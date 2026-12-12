import { LEARNING_MODES, type ModeOverview } from "../domain/category";
import { visibleModeCategories } from "../domain/mode-step";

/**
 * 화면에 보일 읽기 모델: 모드마다 내용 0 과목을 관리자에게만 남기고, 과목이 남지 않는 대분류는 뺀다.
 * 홈(모드 칸 활성·이어서 줄)과 모드 목록이 이 결과 하나를 같이 쓴다 — 규칙을 한 곳에서만 적용하려고
 */
export function visibleOverview(overview: ModeOverview, opts: { showEmpty: boolean }): ModeOverview {
  const out = {} as ModeOverview;
  for (const mode of LEARNING_MODES) out[mode] = visibleModeCategories(overview[mode], opts);
  return out;
}
