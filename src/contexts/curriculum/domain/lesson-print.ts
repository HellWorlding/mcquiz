import type { Lesson, Track } from "./lesson";
import { orderUnits, type SummaryUnitRef } from "./summary";
import { lessonPages } from "./lesson-pages";

/** 인쇄 화면의 레슨 한 편: 본문은 쪽으로 나눠 둔다 (그림 주소 바꾸기는 화면이 replaceImages 로) */
export type PrintLesson = {
  id: string;
  title: string;
  status: "published" | "draft";
  /** 단원 경로 (상위 → 하위). 단원을 못 찾으면 빈 배열 */
  unitPath: string[];
  /** 기본 트랙이면 null */
  trackName: string | null;
  pages: string[];
};

export type PrintMode = "roadmap" | "summary";

/** 인쇄 화면 주소. roadmap = 과목의 게시 레슨 전체, summary = 키워드 요약 */
export const printPath = (mode: PrintMode, subjectId: string): string => `/learn/${mode}/${subjectId}/print`;

/** 내보내기 종류(lesson | summary)에 맞는 인쇄 화면 주소 */
export const printPathOfKind = (kind: "lesson" | "summary", subjectId: string): string => printPath(kind === "lesson" ? "roadmap" : "summary", subjectId);

/** 단원 순서 → 트랙 순서 → 만든 순서(입력 순서)로 정렬해 인쇄용 레슨으로 바꾼다. 학습자에게는 게시된 것만(editor 가 아니면 초안을 뺀다) */
export function buildPrintLessons(lessons: Lesson[], units: SummaryUnitRef[], tracks: Track[], opts: { editor: boolean }): PrintLesson[] {
  const unitIdx = new Map(orderUnits(units).map((u, i) => [u.id, { i, path: u.path }]));
  const trackIdx = new Map(tracks.map((t, i) => [t.id, { i, name: t.name }]));
  return lessons
    .filter((l) => opts.editor || l.status === "published")
    .map((l, n) => ({ l, n }))
    .sort(
      (a, b) =>
        (unitIdx.get(a.l.unitId)?.i ?? 1e9) - (unitIdx.get(b.l.unitId)?.i ?? 1e9) ||
        (a.l.trackId === null ? -1 : (trackIdx.get(a.l.trackId)?.i ?? 1e9)) - (b.l.trackId === null ? -1 : (trackIdx.get(b.l.trackId)?.i ?? 1e9)) ||
        a.n - b.n,
    )
    .map(({ l }) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      unitPath: unitIdx.get(l.unitId)?.path ?? [],
      trackName: l.trackId === null ? null : (trackIdx.get(l.trackId)?.name ?? null),
      pages: lessonPages(l.bodyMd),
    }));
}
