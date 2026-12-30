import type { AuthUser } from "@/contexts/access";
import type { ContentStatus, Lesson, LessonMeta, KeywordSummary, Track, TrackId } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import type { SummaryCountRow, SummaryIndexRow } from "../domain/summary-unit";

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
  /** 과목의 레슨 전부를 본문 포함해 한 번에 (인쇄 화면용). 게시 여부·과목 권한 거름은 RLS 가 한다 */
  listWithBody(subjectId: string): Promise<Lesson[]>;
};

/** 레슨 주소 칸 해석 (주소 2/4). 읽을 수 없는 레슨은 없는 것과 같이 null */
export type LessonAddressRepo = {
  /** 칸(uuid 면 레슨 id, 아니면 그 단원 안의 지금 키워드) → 레슨 메타 */
  lesson(unitId: string | null, segment: string): Promise<LessonMeta | null>;
  /** 그 단원에서 쓰던 옛 키워드 → 레슨 id (가장 최근 기록) */
  oldSlug(unitId: string, slug: string): Promise<string | null>;
};

export type KeywordSummaryRepo = {
  /** 과목의 요약 행 전부 (본문 포함). 인쇄·반입·내보내기용 */
  list(subjectId: string): Promise<KeywordSummary[]>;
  /** 어느 단원에 요약 행이 있는지만 (본문 없음). 게시 거름은 RLS 가 한다 */
  listIndex(subjectId: string): Promise<SummaryIndexRow[]>;
  /**
   * listIndex + 행마다 키워드·★ 수 (본문 없음, DB 함수 curriculum.summary_unit_counts 한 번). 목차 지도용.
   * 함수가 SECURITY INVOKER 라 거름은 표의 RLS 가 한다(학습자는 게시 행만)
   */
  listCounts(subjectId: string): Promise<SummaryCountRow[]>;
  /**
   * 본문 포함, 고른 행만: subjectLevel 이면 과목 단위 행(unit_id null), unitId 를 주면 그 단원의 행.
   * unitId 가 uuid 모양이 아니면 단원 행은 읽지 않는다
   */
  listSome(subjectId: string, pick: { unitId: string | null; subjectLevel: boolean }): Promise<KeywordSummary[]>;
  /**
   * 본문 포함, body.units 키가 있는 단원 행(unit_id 있음)만. 그 칸의 unit_path 가 다른 단원을 가리킬 수 있어 목차·강 화면이 따로 읽는다.
   * 반입기(kind=keywords)는 이런 행을 만들지 않아 보통 0행. 거름은 RLS 가 한다
   */
  listWithUnitParts(subjectId: string): Promise<KeywordSummary[]>;
  /** 게스트(anon)용: 공개 과목의 게시 요약만. 거름은 DB 함수가 한다 */
  listGuest(subjectId: string): Promise<KeywordSummary[]>;
};

/** 반입·내보내기 결과: Result 와 같되 실패에 종류(code)를 달 수 있다. forbidden = 쓰기·읽기 권한 없음 (API 가 403 으로 바꾼다) */
export type ContentResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: "forbidden" | "conflict" };

/** 개념 확인 문항 한 개 (반입 함수 입력). 선지 ord 는 1..n */
export type CheckQuestionInput = {
  prompt: string;
  choices: { ord: number; text: string; explanation: string | null }[];
  /** 단일 정답은 correct_choice (옛 모양, MA21), 복수 정답은 correct_choices — 둘 중 하나만 싣는다 */
  correct_choice?: number;
  correct_choices?: number[];
  explanation: string | null;
  hint: string | null;
  topic: string | null;
  difficulty: string | null;
  tags: string[];
  format: string;
};

export type LessonImportInput = {
  subjectId: string;
  unitId: string;
  trackId: TrackId;
  title: string;
  bodyMd: string;
  status: ContentStatus;
  pageCount: number;
  questions: CheckQuestionInput[];
  /** true 면 아무것도 쓰지 않고 같은 모양의 보고만 (check 모드) */
  dryRun: boolean;
};
export type LessonImportOutcome = {
  lessonId: string | null;
  action: "create" | "update";
  /** 반입 뒤의 version (check 모드면 반입하면 될 값) */
  version: number;
  checks: { add: number; keep: number; detach: number; delete: number };
  /** 새 쪽 수에 맞춰 잘린(될) 진도 행 수 */
  progressTrimmed: number;
};
export type ExportedCheck = { lessonId: string; ord: number; question: Record<string, unknown> };

/** 반입·내보내기 쓰기 포트. 권한은 DB 가 정한다 (canEdit 은 안내용 사전 확인, 쓰기는 함수·RLS 가 다시 막는다) */
export type ContentRepo = {
  /** 이 과목에 레슨·요약을 쓸 수 있는가 (관리자의 관리 과목 또는 개인 과목 주인). 없는 과목도 false */
  canEdit(subjectId: string): Promise<boolean>;
  /** DB 오류는 사용자에게 보여도 되는 문구로 바꿔 err 로 돌려준다 */
  importLesson(input: LessonImportInput): Promise<ContentResult<LessonImportOutcome>>;
  /** 요약 한 문서(과목·트랙당 unit_id null 한 행)를 만들거나 덮어쓴다 */
  upsertSummary(input: { subjectId: string; trackId: TrackId; status: ContentStatus; body: Record<string, unknown> }): Promise<ContentResult<{ action: "create" | "update"; id: string }>>;
  /**
   * 단원별 요약 행(unit_id = 그 단원)들을 한 문장 upsert(on conflict subject_id,unit_id,track_id)로 한꺼번에 저장한다: 모두 저장되거나 모두 안 된다.
   * 저장 직전에 행을 다시 읽어, 읽은 뒤 바뀌었거나(updated_at 다름) 새로 생겼으면 code "conflict" 로 돌려준다 (덮어쓰지 않는다).
   * 재확인과 upsert 는 별개 요청이라 그 사이(수 ms)의 변경은 못 막는다 — 행마다 updated_at 조건을 걸려면 DB 함수(마이그레이션)가 필요하다.
   * expectedUpdatedAt null = 새 행(그 사이 생겼으면 conflict). 기존 행의 status 는 읽은 값 그대로 다시 쓴다
   */
  saveUnitSummaries(input: { subjectId: string; trackId: TrackId; rows: { unitId: string; expectedUpdatedAt: string | null; status: ContentStatus; body: Record<string, unknown> }[] }): Promise<ContentResult<{ saved: number }>>;
  /** 내보내기: 본문 포함 레슨 전부 (초안 포함, 편집자만 부른다) */
  listLessons(subjectId: string): Promise<Lesson[]>;
  listChecks(subjectId: string): Promise<ExportedCheck[]>;
};

/** 반입·내보내기 deps: 읽기 deps + 단원 목록(catalog 공개 API 가 채운다) + 쓰기 포트 */
export type ContentDeps = CurriculumDeps & {
  units: { list(subjectId: string): Promise<SummaryUnitRef[]> };
  content: ContentRepo;
};

export type CurriculumDeps = {
  /** 토큰에서 읽은 로그인 사용자 (null = 게스트). 권한은 RLS 가 정하므로 프로필(관리자 여부)은 쓰지 않는다 */
  user: AuthUser | null;
  tracks: TrackRepo;
  lessons: LessonRepo;
  summaries: KeywordSummaryRepo;
};

/** 레슨 그림 저장소 포트(비공개 버킷). 권한은 storage 정책(RLS)이 정한다 */
export type ImageRepo = {
  /** 서명 업로드 주소. 편집자가 아니면(정책 거부) null */
  createUploadUrl(path: string): Promise<{ path: string; token: string } | null>;
  /** 경로마다 서명 읽기 주소를 한 번에 만든다. 읽을 수 없거나 없는 파일은 결과에서 빠진다 */
  signedUrls(paths: string[], expiresInSeconds: number): Promise<Record<string, string>>;
};

/** 그림 deps: 읽기 deps + 그림 저장소 */
export type ImageDeps = CurriculumDeps & { images: ImageRepo };
