import type { ModeCategory } from "./category";
import { categorySegment, subjectAddress, type SubjectAddress } from "./address";

/** 주소의 cat 값으로 "기타"(대분류 없음) 묶음을 가리킬 때 쓰는 값 */
export const NO_CATEGORY_PARAM = "none";

/** 옛 주소 ?cat= 의 값: 대분류 id, 없으면 "none" (옛 주소를 새 주소로 넘길 때만 쓴다) */
export const categoryParam = (c: Pick<ModeCategory, "id">): string => c.id ?? NO_CATEGORY_PARAM;

/** 대분류 칸이 이 대분류를 가리키는가: 지금 칸(키워드·etc), 대분류 id, 옛 ?cat= 값(id·none) 모두 받는다 */
export const matchesCategory = (c: Pick<ModeCategory, "id" | "slug">, seg: string): boolean =>
  seg === categorySegment(c) || seg === categoryParam(c);

/**
 * 모드 목록에서 지금 보여 줄 단계.
 * - empty: 그 모드에서 볼 수 있는 과목이 없다 ("준비 중")
 * - categories: 대분류 카드
 * - subjects: 한 대분류의 과목 카드. skippedCategories 면 대분류 단계를 건너뛰고 온 것(돌아갈 대분류 목록이 없다)
 * - subject: 과목이 하나뿐이라 과목 화면으로 바로 간다
 * - missing: cat 값(대분류 칸 또는 옛 ?cat= 값)이 볼 수 있는 대분류가 아니다 (없거나 권한 없음 — 둘을 구분하지 않는다)
 */
export type ModeStep =
  | { kind: "empty" }
  | { kind: "categories"; categories: ModeCategory[] }
  | { kind: "subjects"; category: ModeCategory; skippedCategories: boolean }
  | { kind: "subject"; subjectId: string; address: SubjectAddress }
  | { kind: "missing" };

/**
 * 내용 수가 0 인 과목은 관리자에게만 보인다. 일반 사용자·게스트에게는 숨기고, 그래서 과목이 남지 않는 대분류도 숨긴다.
 * (권한이 아니라 화면 규칙이다. 권한은 이미 SQL·RLS 가 걸렀다.)
 */
export function visibleModeCategories(categories: ModeCategory[], opts: { showEmpty: boolean }): ModeCategory[] {
  return categories
    .map((c) => (opts.showEmpty ? c : { ...c, subjects: c.subjects.filter((s) => s.contentCount > 0) }))
    .filter((c) => c.subjects.length > 0);
}

/**
 * 단계 건너뛰기 (PRD-learning-modes 1-6): 볼 수 있는 대분류가 하나면 대분류 단계를, 과목이 하나면 과목 단계를 건너뛴다.
 * noSkip 이면 과목이 하나여도 과목 단계를 건너뛰지 않는다(숨기기 모드에서 마지막 과목만 남았을 때 화면 밖으로 튕기지 않게).
 * showEmpty 는 꼭 준다(기본값 없음): 관리자면 참(내용 0 과목도 보인다). 이미 visibleOverview 로 거른 입력이면 참을 넘겨 다시 거르지 않는다.
 * categories 는 그 모드의 읽기 모델(이미 RLS·게스트 함수로 걸러진 것)이다. 여기서는 권한을 따지지 않고 단계만 고른다.
 */
export function resolveModeStep(categories: ModeCategory[], cat: string | null | undefined, opts: { showEmpty: boolean; noSkip?: boolean }): ModeStep {
  // 건너뛰기 판단은 빈 과목을 숨긴 뒤의 목록 기준
  const visible = visibleModeCategories(categories, opts);
  if (visible.length === 0) return cat ? { kind: "missing" } : { kind: "empty" };
  let category: ModeCategory | undefined;
  if (cat) {
    category = visible.find((c) => matchesCategory(c, cat));
    if (!category) return { kind: "missing" };
  } else if (visible.length === 1) {
    category = visible[0];
  } else {
    return { kind: "categories", categories: visible };
  }
  if (category.subjects.length === 1 && !opts.noSkip) {
    const s = category.subjects[0];
    return { kind: "subject", subjectId: s.id, address: subjectAddress({ ...s, categoryId: category.id }, category.slug) };
  }
  return { kind: "subjects", category, skippedCategories: visible.length === 1 };
}
