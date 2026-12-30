/**
 * 레슨·요약 강 키워드 주소 (주소 2/4, 순수). 과목 주소 앞부분(`/learn/<모드>/<대분류>/<과목>`)과 단원 칸은 catalog 의 subjectHref·unitSegments 가 만든다.
 * 레슨: `<과목 주소>/<단원 칸…>/lesson/<레슨 칸>` — 단원 키워드 lesson 은 예약어라 하위 단원과 겹치지 않는다. 키워드가 빈 레슨은 id 칸.
 */
const enc = (parts: readonly string[]) => parts.map(encodeURIComponent).join("/");

/** 레슨 칸: 키워드가 있으면 키워드, 없으면 id */
export const lessonSegment = (l: { id: string; slug?: string | null }): string => l.slug || l.id;

/** 레슨 화면 주소. query 는 `?track=…` 처럼 그대로 붙인다 */
export const lessonHref = (subjectHref: string, unitSegments: readonly string[], lesson: { id: string; slug?: string | null }, query = ""): string =>
  `${subjectHref}/${enc([...unitSegments, "lesson", lessonSegment(lesson)])}${query}`;

/** 키워드 요약 강 화면 주소 `<과목 주소>/<단원 칸…>` */
export const summaryUnitHref = (subjectHref: string, unitSegments: readonly string[]): string => `${subjectHref}/${enc(unitSegments)}`;

/** 인쇄 화면 주소 `<과목 주소>/print` */
export const printHref = (subjectHref: string): string => `${subjectHref}/print`;
