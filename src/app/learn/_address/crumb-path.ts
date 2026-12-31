import { NO_CATEGORY_SLUG, modeHref, subjectHref, type LearningMode, type SubjectAddress } from "@/contexts/catalog";

/**
 * 학습 화면 위의 경로 표시 한 줄 (주소 3/4, 순수): `대분류 › 과목 › 단원 › … › 레슨`. 과목 화면부터 붙는다.
 * 링크는 대분류·과목 칸만(같은 모드의 키워드 주소). 단원 칸은 모든 모드에서 이름만 — 열 수 있는 단원 화면이 모드·요약 유무마다 달라 404 링크를 만들지 않는다.
 * 마지막 칸(지금 화면)은 링크가 아니다(href null).
 */
export type Crumb = { name: string; href: string | null };

export type CrumbInput = {
  address: SubjectAddress;
  /** 대분류 이름. 대분류 칸이 etc 면 쓰지 않는다. null 이면 칸 키워드를 보인다 */
  categoryName: string | null;
  /** 대분류 칸이 etc 일 때 이름 (i18n "기타") */
  otherName: string;
  subjectName: string;
  /** 단원 칸: 과목의 단원 목록과 마지막 단원 (최상위 → 그 단원 순으로 칸을 만든다) */
  units?: readonly { id: string; parentId: string | null; title: string }[];
  unitId?: string | null;
  /** 레슨 칸 이름 (레슨 화면) */
  lessonTitle?: string;
};

export function buildCrumbs(mode: LearningMode, input: CrumbInput): Crumb[] {
  const { address } = input;
  const categoryName = address.category === NO_CATEGORY_SLUG ? input.otherName : (input.categoryName ?? address.category);
  const out: Crumb[] = [
    { name: categoryName, href: `${modeHref(mode)}/${encodeURIComponent(address.category)}` },
    { name: input.subjectName, href: subjectHref(mode, address) },
  ];
  if (input.units && input.unitId) {
    const byId = new Map(input.units.map((u) => [u.id, u]));
    const chain: Crumb[] = [];
    for (let cur = byId.get(input.unitId), guard = 0; cur && guard < 20; guard++) {
      chain.unshift({ name: cur.title, href: null });
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    out.push(...chain);
  }
  if (input.lessonTitle !== undefined) out.push({ name: input.lessonTitle, href: null });
  // 마지막 칸은 지금 화면
  out[out.length - 1] = { ...out[out.length - 1], href: null };
  return out;
}
