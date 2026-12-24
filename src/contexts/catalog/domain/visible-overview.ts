import { LEARNING_MODES, type ModeOverview } from "./category";
import { visibleModeCategories } from "./mode-step";

/**
 * 화면에 보일 읽기 모델: 모드마다 내용 0 과목을 관리자에게만 남기고, 과목이 남지 않는 대분류는 뺀다.
 * 홈(모드 칸 활성·이어서 줄)과 모드 목록이 이 결과 하나를 같이 쓴다 — 규칙을 한 곳에서만 적용하려고
 */
export function visibleOverview(overview: ModeOverview, opts: { showEmpty: boolean }): ModeOverview {
  const out = {} as ModeOverview;
  for (const mode of LEARNING_MODES) out[mode] = visibleModeCategories(overview[mode], opts);
  return out;
}

/** 내가 숨긴 대분류·과목 (D-053). 다른 컨텍스트가 모은 id 를 받아 쓴다 */
export type HiddenInOverview = { categoryIds: readonly string[]; subjectIds: readonly string[] };

/**
 * 개인 숨기기: 숨긴 대분류의 과목 전부와 숨긴 과목을 모든 모드에서 뺀다. 과목이 남지 않는 대분류도 뺀다.
 * 내 화면만의 규칙이다(권한·다른 사람 화면과 무관). 숨긴 것이 없으면 입력을 그대로 돌려준다
 */
export function hideInOverview(overview: ModeOverview, hidden: HiddenInOverview): ModeOverview {
  if (hidden.categoryIds.length === 0 && hidden.subjectIds.length === 0) return overview;
  const cats = new Set(hidden.categoryIds);
  const subs = new Set(hidden.subjectIds);
  const out = {} as ModeOverview;
  for (const mode of LEARNING_MODES) {
    out[mode] = overview[mode]
      .filter((c) => !(c.id && cats.has(c.id)))
      .map((c) => ({ ...c, subjects: c.subjects.filter((s) => !subs.has(s.id)) }))
      .filter((c) => c.subjects.length > 0);
  }
  return out;
}
