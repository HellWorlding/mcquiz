import { NO_CATEGORY_SLUG, modeHref, subjectHref, unitSegments, type LearningMode, type SubjectAddress } from "@/contexts/catalog";

/**
 * 학습 화면 위의 경로 표시 한 줄 (주소 3/4, 순수): `대분류 › 과목 › 단원 › … › 레슨`.
 * 칸마다 그 층의 키워드 주소(같은 모드). 마지막 칸(지금 화면)은 링크가 아니다(href null).
 * 단원 화면이 있는 모드는 키워드 요약뿐이라, 다른 모드의 단원 칸은 이름만 보인다(눌러도 열 화면이 없다).
 */
export type Crumb = { name: string; href: string | null };

/** 단원 화면(…/<단원 칸…>)이 있는 모드 */
const UNIT_PAGE_MODES: readonly LearningMode[] = ["summary"];

type UnitLike = Parameters<typeof unitSegments>[0][number] & { title: string };

export type CrumbInput = {
  address: SubjectAddress;
  /** 대분류 이름. 대분류 칸이 etc 면 쓰지 않는다. null 이면 칸 키워드를 보인다 */
  categoryName: string | null;
  /** 대분류 칸이 etc 일 때 이름 (i18n "기타") */
  otherName: string;
  /** 과목 칸 이름. 없으면 과목 화면이 끝 칸이 아니어도 경로가 대분류에서 멈춘다 */
  subjectName?: string;
  /** 단원 칸: 과목의 단원 목록과 마지막 단원 (최상위 → 그 단원 순으로 칸을 만든다) */
  units?: readonly UnitLike[];
  unitId?: string | null;
  /** 레슨 칸 이름 (레슨 화면) */
  lessonTitle?: string;
};

export function buildCrumbs(mode: LearningMode, input: CrumbInput): Crumb[] {
  const { address } = input;
  const out: Crumb[] = [];
  const categoryName = address.category === NO_CATEGORY_SLUG ? input.otherName : (input.categoryName ?? address.category);
  out.push({ name: categoryName, href: `${modeHref(mode)}/${encodeURIComponent(address.category)}` });
  if (input.subjectName !== undefined) {
    out.push({ name: input.subjectName, href: subjectHref(mode, address) });
    if (input.units && input.unitId) {
      const byId = new Map(input.units.map((u) => [u.id, u]));
      const chain: UnitLike[] = [];
      for (let cur = byId.get(input.unitId), guard = 0; cur && guard < 20; guard++) {
        chain.unshift(cur);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      const segs = unitSegments([...input.units], input.unitId);
      const linked = UNIT_PAGE_MODES.includes(mode);
      chain.forEach((u, i) => out.push({ name: u.title, href: linked && segs.length === chain.length ? subjectHref(mode, address, ...segs.slice(0, i + 1)) : null }));
    }
    if (input.lessonTitle !== undefined) out.push({ name: input.lessonTitle, href: null });
  }
  // 마지막 칸은 지금 화면
  out[out.length - 1] = { ...out[out.length - 1], href: null };
  return out;
}
