import type { Db, Row } from "@/shared/db/types";
import type { LessonRepo, KeywordSummaryRepo, TrackRepo } from "../../application/ports";
import type { ContentStatus, LessonMeta, KeywordSummary, Track } from "../../domain/lesson";

/** 메타 열만. 본문(body_md)은 목록·지도에서 읽지 않는다 */
export const LESSON_META_COLUMNS = "id, subject_id, unit_id, track_id, title, status, version, updated_at";

type MetaRow = Pick<Row<"curriculum", "lessons">, "id" | "subject_id" | "unit_id" | "track_id" | "title" | "status" | "version" | "updated_at">;

const status = (s: string): ContentStatus => (s === "published" ? "published" : "draft");

export const toLessonMeta = (r: MetaRow): LessonMeta => ({
  id: r.id, subjectId: r.subject_id, unitId: r.unit_id, trackId: r.track_id, title: r.title, status: status(r.status), version: r.version, updatedAt: r.updated_at,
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

export function trackRepo(db: Db): TrackRepo {
  return {
    async list(subjectId) {
      const res = await db.schema("curriculum").from("tracks").select("*").eq("subject_id", subjectId).order("sort").order("level");
      return must(res, "트랙 조회").map(toTrack);
    },
  };
}

export function lessonRepo(db: Db): LessonRepo {
  const t = () => db.schema("curriculum").from("lessons");
  return {
    async listMeta(subjectId, opts) {
      let q = t().select(LESSON_META_COLUMNS).eq("subject_id", subjectId);
      if (opts?.trackId !== undefined) q = opts.trackId === null ? q.is("track_id", null) : q.eq("track_id", opts.trackId);
      const res = await q.order("created_at").order("id");
      return must(res, "레슨 목록 조회").map(toLessonMeta);
    },
    async byId(id) {
      const res = await t().select("*").eq("id", id).maybeSingle();
      const r = must(res, "레슨 조회");
      return r ? { ...toLessonMeta(r), bodyMd: r.body_md, createdBy: r.created_by } : null;
    },
  };
}

export function summaryRepo(db: Db): KeywordSummaryRepo {
  return {
    async list(subjectId) {
      const res = await db.schema("curriculum").from("summaries").select("*").eq("subject_id", subjectId).order("created_at");
      return must(res, "요약 조회").map(toKeywordSummary);
    },
  };
}
