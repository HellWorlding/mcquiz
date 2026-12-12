import { err, ok, type Result } from "@/shared/result";

/** 레슨·요약의 게시 상태. 학습자에게는 published 만 보인다 (관리자·개인 과목 주인은 draft 도) */
export type ContentStatus = "draft" | "published";
export const CONTENT_STATUSES: readonly ContentStatus[] = ["draft", "published"];
export const isContentStatus = (v: unknown): v is ContentStatus => typeof v === "string" && (CONTENT_STATUSES as readonly string[]).includes(v);

/** 트랙: 같은 과목 안의 난이도 단계. 트랙이 없는 과목은 기본 트랙(trackId null) 하나로 본다 */
export type Track = { id: string; subjectId: string; name: string; level: number; sort: number };
/** 기본 트랙 = trackId null */
export const DEFAULT_TRACK = null;
export type TrackId = string | null;

/** 레슨 메타: 목록·로드맵 지도용. 본문(body_md)은 들어 있지 않다 */
export type LessonMeta = {
  id: string;
  subjectId: string;
  unitId: string;
  trackId: TrackId;
  title: string;
  status: ContentStatus;
  version: number;
  updatedAt: string;
};
export type Lesson = LessonMeta & { bodyMd: string; createdBy: string | null };

/** 키워드 요약. unitId null 이면 과목 전체 결론. body 모양은 mcquiz-summary v1 (반입 조각에서 검증) */
export type KeywordSummary = { id: string; subjectId: string; unitId: string | null; trackId: TrackId; body: Record<string, unknown>; status: ContentStatus; updatedAt: string };

export const TRACK_NAME_MAX = 40;
export const LESSON_TITLE_MAX = 200;
/** 레슨 한 편 본문 상한 (UTF-8 바이트, 이슈 #110 9절 5). DB 제약과 같은 값 */
export const LESSON_BODY_MAX_BYTES = 200 * 1024;

const trimmedName = (raw: string, max: number, what: string): Result<string> => {
  const v = raw.trim();
  if (!v) return err(`${what}을 입력하세요.`);
  if ([...v].length > max) return err(`${what}은 ${max}자까지입니다.`);
  return ok(v);
};

export const validateTrackName = (raw: string): Result<string> => trimmedName(raw, TRACK_NAME_MAX, "트랙 이름");
export const validateLessonTitle = (raw: string): Result<string> => trimmedName(raw, LESSON_TITLE_MAX, "레슨 제목");

export function validateLessonBody(body: string): Result<string> {
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > LESSON_BODY_MAX_BYTES) return err(`레슨 본문은 ${LESSON_BODY_MAX_BYTES / 1024}KB 까지입니다 (지금 ${Math.ceil(bytes / 1024)}KB).`);
  return ok(body);
}

/** 단원×트랙 한 칸의 열쇠. 한 칸에 레슨은 한 편 (기본 트랙 포함) */
export const lessonSlotKey = (unitId: string, trackId: TrackId): string => `${unitId}:${trackId ?? "default"}`;

/** 트랙 순서: sort → level → 이름 */
export function sortTracks(tracks: Track[]): Track[] {
  return [...tracks].sort((a, b) => a.sort - b.sort || a.level - b.level || a.name.localeCompare(b.name, "ko"));
}

/** 한 트랙의 레슨만 (기본 트랙은 trackId null) */
export const lessonsOfTrack = <T extends { trackId: TrackId }>(lessons: T[], trackId: TrackId): T[] => lessons.filter((l) => l.trackId === trackId);
