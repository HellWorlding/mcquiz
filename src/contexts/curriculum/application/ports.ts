import type { CurrentUser } from "@/contexts/access";
import type { Lesson, LessonMeta, KeywordSummary, Track, TrackId } from "../domain/lesson";

/** 트랙 목록. RLS 가 읽을 수 있는 과목만 돌려준다 */
export type TrackRepo = {
  list(subjectId: string): Promise<Track[]>;
};

export type LessonRepo = {
  /** 메타만 (본문 body_md 를 읽지 않는다). trackId 를 주면 그 트랙만, undefined 면 전부. 게시 여부 거름은 RLS 가 한다 */
  listMeta(subjectId: string, opts?: { trackId?: TrackId }): Promise<LessonMeta[]>;
  /** 본문 포함 한 편. 읽을 수 없으면 null */
  byId(id: string): Promise<Lesson | null>;
};

export type KeywordSummaryRepo = {
  list(subjectId: string): Promise<KeywordSummary[]>;
};

export type CurriculumDeps = {
  user: CurrentUser | null;
  tracks: TrackRepo;
  lessons: LessonRepo;
  summaries: KeywordSummaryRepo;
};
