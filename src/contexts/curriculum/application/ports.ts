import type { CurrentUser } from "@/contexts/access";
import type { Lesson, LessonMeta, KeywordSummary, Track, TrackId } from "../domain/lesson";

/** 트랙 목록. RLS 가 읽을 수 있는 과목만 돌려준다 */
export type TrackRepo = {
  list(subjectId: string): Promise<Track[]>;
  /** 이 과목의 트랙·레슨을 쓸 수 있는가 (curriculum.editable_subject_ids). 확인 실패는 false */
  canEdit(subjectId: string): Promise<boolean>;
  /** 새 트랙. RLS 가 막아 0행이면 null. 이름 중복·20개 초과는 throw */
  create(input: { subjectId: string; name: string; level: number; sort: number }): Promise<Track | null>;
  /** 이름 바꾸기. 0행(권한 없음·없는 트랙)이면 null */
  rename(subjectId: string, trackId: string, name: string): Promise<Track | null>;
  /** 순서(sort) 일괄 바꾸기, 한 번의 쓰기. 반영된 행 수를 돌려준다 */
  setSorts(subjectId: string, changes: { id: string; sort: number }[]): Promise<number>;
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
