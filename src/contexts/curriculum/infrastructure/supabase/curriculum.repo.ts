import type { Db, Row } from "@/shared/db/types";
import type { Json } from "@/shared/db/database.types";
import { ok } from "@/shared/result";
import type { ContentRepo, ContentResult, LessonAddressRepo, LessonRepo, KeywordSummaryRepo, TrackRepo } from "../../application/ports";
import type { ContentStatus, LessonMeta, KeywordSummary, Track } from "../../domain/lesson";

/** 메타 열만. 본문(body_md)은 목록·지도에서 읽지 않는다 */
export const LESSON_META_COLUMNS = "id, subject_id, unit_id, track_id, title, status, version, updated_at, slug";

type MetaRow = Pick<Row<"curriculum", "lessons">, "id" | "subject_id" | "unit_id" | "track_id" | "title" | "status" | "version" | "updated_at"> & { slug?: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const status = (s: string): ContentStatus => (s === "published" ? "published" : "draft");

export const toLessonMeta = (r: MetaRow): LessonMeta => ({
  id: r.id, subjectId: r.subject_id, unitId: r.unit_id, trackId: r.track_id, title: r.title, status: status(r.status), version: r.version, updatedAt: r.updated_at, slug: r.slug ?? null,
});
export const toTrack = (r: Row<"curriculum", "tracks">): Track => ({ id: r.id, subjectId: r.subject_id, name: r.name, level: r.level, sort: r.sort });
export const toKeywordSummary = (r: Row<"curriculum", "summaries">): KeywordSummary => ({
  id: r.id, subjectId: r.subject_id, unitId: r.unit_id, trackId: r.track_id,
  body: r.body && typeof r.body === "object" && !Array.isArray(r.body) ? (r.body as Record<string, unknown>) : {},
  status: status(r.status), updatedAt: r.updated_at,
});

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

/** PostgREST 응답 상한(max_rows, 로컬·원격 1000)보다 작은 쪽 크기. 이보다 적게 오면 마지막 쪽이다 */
export const PAGE_SIZE = 500;

/** 정렬이 고정된 질의를 마지막 쪽까지 읽어 모은다. 어느 쪽이든 실패하면 던진다(일부만 담긴 성공을 돌려주지 않는다) */
export async function readAll<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const rows = must(await page(from, from + PAGE_SIZE - 1), what);
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
  }
}

export function trackRepo(db: Db): TrackRepo {
  return {
    async list(subjectId) {
      const res = await db.schema("curriculum").from("tracks").select("*").eq("subject_id", subjectId).order("sort").order("level");
      return must(res, "트랙 조회").map(toTrack);
    },
    async canEdit(subjectId) {
      const res = await db.schema("curriculum").rpc("editable_subject_ids");
      return !res.error && (res.data ?? []).includes(subjectId);
    },
    async create({ subjectId, name, level, sort }) {
      const res = await db.schema("curriculum").from("tracks").insert({ subject_id: subjectId, name, level, sort }).select("*");
      return must(res, "트랙 만들기")[0] ? toTrack(must(res, "트랙 만들기")[0]) : null;
    },
    async rename(subjectId, trackId, name) {
      const res = await db.schema("curriculum").from("tracks").update({ name }).eq("id", trackId).eq("subject_id", subjectId).select("*");
      const row = must(res, "트랙 이름 바꾸기")[0];
      return row ? toTrack(row) : null;
    },
    async setSorts(subjectId, changes) {
      if (changes.length === 0) return 0;
      // id 마다 sort 가 달라 update 한 번으로는 못 쓴다 → 읽은 행에 새 sort 를 얹어 upsert 한 번(행마다 보내지 않는다)
      const cur = await db.schema("curriculum").from("tracks").select("*").eq("subject_id", subjectId).in("id", changes.map((c) => c.id));
      const rows = must(cur, "트랙 조회");
      const sorts = new Map(changes.map((c) => [c.id, c.sort]));
      const res = await db.schema("curriculum").from("tracks").upsert(rows.map((r) => ({ ...r, sort: sorts.get(r.id) ?? r.sort })), { onConflict: "id" }).select("id");
      return must(res, "트랙 순서 바꾸기").length;
    },
  };
}

export function lessonRepo(db: Db): LessonRepo {
  const t = () => db.schema("curriculum").from("lessons");
  return {
    async listMeta(subjectId, opts) {
      let q = t().select(LESSON_META_COLUMNS).eq("subject_id", subjectId);
      if (opts?.trackId !== undefined) q = opts.trackId === null ? q.is("track_id", null) : q.eq("track_id", opts.trackId);
      const rows = await readAll("레슨 목록 조회", (a, b) => q.order("created_at").order("id").range(a, b));
      return rows.map(toLessonMeta);
    },
    async byId(id) {
      const res = await t().select("*").eq("id", id).maybeSingle();
      const r = must(res, "레슨 조회");
      return r ? { ...toLessonMeta(r), bodyMd: r.body_md, createdBy: r.created_by } : null;
    },
    async listWithBody(subjectId) {
      const rows = await readAll("레슨 본문 목록 조회", (a, b) => t().select("*").eq("subject_id", subjectId).order("created_at").order("id").range(a, b));
      return rows.map((r) => ({ ...toLessonMeta(r), bodyMd: r.body_md, createdBy: r.created_by }));
    },
  };
}

/**
 * 레슨 주소 칸 해석 (주소 2/4, 세션 클라이언트 — 읽을 수 없는 레슨·초안은 RLS 가 숨긴다).
 * uuid 칸은 id 로(단원 무관: 옛 주소·키워드 빈 레슨), 아니면 그 단원 안의 지금 키워드로. 옛 키워드는 curriculum.resolve_old_lesson_slug
 */
export function lessonAddressRepo(db: Db): LessonAddressRepo {
  const t = () => db.schema("curriculum").from("lessons");
  return {
    async lesson(unitId, segment) {
      if (!UUID.test(segment) && !unitId) return null;
      const q = t().select(LESSON_META_COLUMNS);
      const [r] = must(await (UUID.test(segment) ? q.eq("id", segment) : q.eq("unit_id", unitId!).eq("slug", segment)).limit(1), "레슨 주소 조회") ?? [];
      return r ? toLessonMeta(r) : null;
    },
    async oldSlug(unitId, slug) {
      const res = await db.schema("curriculum").rpc("resolve_old_lesson_slug", { p_unit: unitId, p_slug: slug });
      return must(res, "레슨 옛 주소 조회") ?? null;
    },
  };
}

/** curriculum.summary_unit_counts 한 행. unit_id·track_id 는 null 가능 */
type CountRow = { unit_id: string | null; track_id: string | null; status: string; keywords: number | null; starred: number | null };

/**
 * curriculum.summary_unit_counts(20261226141710) 호출. 생성 타입(database.types.ts)에 아직 이 함수가 없어 rpc 모양만 좁혀 부른다.
 * npm run db:types 로 타입을 다시 만들면 db.schema("curriculum").rpc("summary_unit_counts", …) 로 바꿔도 된다
 */
const countsRpc = (db: Db) => {
  const cur = db.schema("curriculum") as unknown as {
    rpc(fn: "summary_unit_counts", args: { p_subject: string }): PromiseLike<{ data: CountRow[] | null; error: { message: string } | null }>;
  };
  return cur.rpc.bind(cur);
};

export function summaryRepo(db: Db): KeywordSummaryRepo {
  return {
    async list(subjectId) {
      const res = await db.schema("curriculum").from("summaries").select("*").eq("subject_id", subjectId).order("created_at");
      return must(res, "요약 조회").map(toKeywordSummary);
    },
    async listIndex(subjectId) {
      const res = await db.schema("curriculum").from("summaries").select("unit_id, track_id, status").eq("subject_id", subjectId);
      return must(res, "요약 목록 조회").map((r) => ({ unitId: r.unit_id, trackId: r.track_id, status: status(r.status) }));
    },
    async listCounts(subjectId) {
      const res = await countsRpc(db)("summary_unit_counts", { p_subject: subjectId });
      return (must(res, "요약 목차 조회") ?? []).map((r) => ({ unitId: r.unit_id, trackId: r.track_id, status: status(r.status), keywords: r.keywords ?? 0, starred: r.starred ?? 0 }));
    },
    async listSome(subjectId, { unitId, subjectLevel }) {
      const id = unitId && UUID.test(unitId) ? unitId : null;
      if (!id && !subjectLevel) return [];
      const q = db.schema("curriculum").from("summaries").select("*").eq("subject_id", subjectId);
      // id 는 uuid 모양으로 확인했으므로 or 필터 문자열에 넣어도 안전하다
      const res = await (id && subjectLevel ? q.or(`unit_id.is.null,unit_id.eq.${id}`) : id ? q.eq("unit_id", id) : q.is("unit_id", null)).order("created_at");
      return must(res, "요약 조회").map(toKeywordSummary);
    },
    async listWithUnitParts(subjectId) {
      // body->units 가 SQL null 이 아닌 단원 행 (키가 없으면 null). 빈 배열·json null 도 오지만 앱이 경로 칸만 골라 쓴다
      const res = await db.schema("curriculum").from("summaries").select("*").eq("subject_id", subjectId).not("unit_id", "is", null).not("body->units", "is", null).order("created_at");
      return must(res, "요약 조회").map(toKeywordSummary);
    },
    async listGuest(subjectId) {
      const res = await db.schema("curriculum").rpc("guest_summaries", { p_subject: subjectId });
      // 함수 반환 타입은 null 가능 열을 non-null 로 생성한다(supabase gen 한계) — 표 행과 같은 모양이다
      return (must(res, "게스트 요약 조회") as unknown as Row<"curriculum", "summaries">[]).map(toKeywordSummary);
    },
  };
}

const failure = (e: { code?: string; message: string }, what: string): ContentResult<never> => ({
  ok: false,
  error: importErrorMessage(e, what),
  ...(e.code === "42501" ? { code: "forbidden" as const } : {}),
});

/** DB 오류를 사용자에게 보여도 되는 문구로. 반입 함수가 직접 올린 오류(42501·22023)만 메시지를 그대로 쓴다 (한국어 문구, 이름·정책 없음) */
export function importErrorMessage(e: { code?: string; message: string }, what: string): string {
  if (e.code === "42501" || e.code === "22023") return e.message;
  if (e.code === "28000") return "로그인이 필요합니다.";
  if (e.code === "23505") return `${what}: 같은 단원·트랙의 항목이 동시에 저장되었습니다. 다시 시도하세요.`;
  console.error(`curriculum: ${what} 실패`, e.code, e.message);
  return `${what}을 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.`;
}

type ImportReply = { lesson_id: string | null; action: "create" | "update"; version: number; checks: { add: number; keep: number; detach: number; delete: number }; progress_trimmed: number };

/** 반입·내보내기 쓰기 포트. 세션(RLS) 클라이언트만 쓴다 — 권한은 import_lesson 함수와 표의 RLS 가 정한다 */
export function contentRepo(db: Db): ContentRepo {
  const cur = () => db.schema("curriculum");
  return {
    async canEdit(subjectId) {
      const res = await cur().rpc("editable_subject_ids");
      return must(res, "편집 권한 조회").includes(subjectId);
    },
    async importLesson(i) {
      const res = await cur().rpc("import_lesson", {
        p_subject: i.subjectId, p_unit: i.unitId, p_track: i.trackId as string, p_title: i.title, p_body_md: i.bodyMd, p_status: i.status,
        p_page_count: i.pageCount, p_questions: i.questions as unknown as Json, p_dry_run: i.dryRun,
      });
      if (res.error) return failure(res.error, "레슨");
      const r = res.data as unknown as ImportReply;
      return ok({ lessonId: r.lesson_id, action: r.action, version: r.version, checks: r.checks, progressTrimmed: r.progress_trimmed });
    },
    async upsertSummary({ subjectId, trackId, status, body }) {
      const q = cur().from("summaries").select("id").eq("subject_id", subjectId).is("unit_id", null);
      const found = await (trackId === null ? q.is("track_id", null) : q.eq("track_id", trackId)).maybeSingle();
      if (found.error) return failure(found.error, "요약");
      if (found.data) {
        const upd = await cur().from("summaries").update({ body: body as NonNullable<Json>, status }).eq("id", found.data.id).select("id").maybeSingle();
        if (upd.error) return failure(upd.error, "요약");
        // RLS 가 쓰기를 막으면 오류 없이 0행이다
        return upd.data ? ok({ action: "update" as const, id: upd.data.id }) : ({ ok: false as const, error: "이 과목에 요약을 넣을 권한이 없습니다.", code: "forbidden" as const });
      }
      const ins = await cur().from("summaries").insert({ subject_id: subjectId, track_id: trackId, unit_id: null, body: body as NonNullable<Json>, status }).select("id").single();
      if (ins.error) return failure(ins.error, "요약");
      return ok({ action: "create" as const, id: ins.data.id });
    },
    async saveUnitSummaries({ subjectId, trackId, rows }) {
      const TOO_BIG = "합친 요약이 200KB 를 넘습니다. 아무것도 저장하지 않았습니다.";
      const CONFLICT = "읽은 뒤 요약이 바뀌었습니다. 다시 check 하세요 (아무것도 저장하지 않았습니다).";
      if (!rows.length) return ok({ saved: 0 });
      // 저장 직전 재확인: 읽을 때와 같은 행(updated_at)인지, 새 행이 그 사이 생기지 않았는지
      const q = cur().from("summaries").select("unit_id, updated_at").eq("subject_id", subjectId).in("unit_id", rows.map((r) => r.unitId));
      const now = await (trackId === null ? q.is("track_id", null) : q.eq("track_id", trackId));
      if (now.error) return failure(now.error, "요약");
      const have = new Map((now.data ?? []).map((r) => [r.unit_id, r.updated_at]));
      if (rows.some((r) => (r.expectedUpdatedAt === null ? have.has(r.unitId) : have.get(r.unitId) !== r.expectedUpdatedAt))) return { ok: false as const, error: CONFLICT, code: "conflict" as const };
      const up = await cur()
        .from("summaries")
        .upsert(rows.map((r) => ({ subject_id: subjectId, unit_id: r.unitId, track_id: trackId, status: r.status, body: r.body as NonNullable<Json> })), { onConflict: "subject_id,unit_id,track_id" })
        .select("id");
      if (up.error?.code === "23514") return { ok: false as const, error: TOO_BIG };
      if (up.error) return failure(up.error, "요약");
      // RLS 가 막으면 오류 없이 행이 안 돌아온다
      if ((up.data?.length ?? 0) !== rows.length) return { ok: false as const, error: "이 과목에 요약을 넣을 권한이 없습니다.", code: "forbidden" as const };
      return ok({ saved: rows.length });
    },
    async listLessons(subjectId) {
      const rows = await readAll("레슨 조회", (a, b) => cur().from("lessons").select("*").eq("subject_id", subjectId).order("created_at").order("id").range(a, b));
      return rows.map((r) => ({ ...toLessonMeta(r), bodyMd: r.body_md, createdBy: r.created_by }));
    },
    async listChecks(subjectId) {
      const rows = await readAll("확인 문항 조회", (a, b) => cur().rpc("lesson_checks", { p_subject: subjectId }).range(a, b));
      return rows.map((r) => ({ lessonId: r.lesson_id, ord: r.ord, question: (r.question ?? {}) as Record<string, unknown> }));
    },
  };
}
