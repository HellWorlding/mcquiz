import type { CurrentUser } from "@/contexts/access";
import type { Lesson, KeywordSummary, Track } from "../domain/lesson";
import type { ContentDeps, ContentRepo, CurriculumDeps, LessonImportInput } from "./ports";
import type { SummaryUnitRef } from "../domain/summary";
import { countSummaryBody } from "../domain/summary-unit";

export const learner: CurrentUser = { id: "user", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

/** 인메모리 가짜 포트. RLS 대신 "보이는 과목" 목록으로 거른다 (게시 거름은 seed 에서 이미 걸러졌다고 본다) */
export function fakeDeps(user: CurrentUser | null, seed: { tracks?: Track[]; lessons?: Lesson[]; summaries?: KeywordSummary[]; failLessons?: boolean; editor?: boolean } = {}): CurriculumDeps {
  const tracks = [...(seed.tracks ?? [])];
  const lessons = [...(seed.lessons ?? [])];
  const summaries = [...(seed.summaries ?? [])];
  return {
    user,
    tracks: {
      list: async (subjectId) => tracks.filter((t) => t.subjectId === subjectId),
      canEdit: async () => seed.editor === true,
      async create(i) {
        if (!seed.editor) return null;
        if (tracks.some((t) => t.subjectId === i.subjectId && t.name === i.name)) throw new Error('duplicate key value violates unique constraint "tracks_subject_name_key"');
        const t: Track = { id: `t${tracks.length + 1}`, subjectId: i.subjectId, name: i.name, level: i.level, sort: i.sort };
        tracks.push(t);
        return t;
      },
      async rename(subjectId, trackId, name) {
        const t = seed.editor ? tracks.find((x) => x.id === trackId && x.subjectId === subjectId) : undefined;
        if (!t) return null;
        t.name = name;
        return t;
      },
      async setSorts(subjectId, changes) {
        if (!seed.editor) return 0;
        let n = 0;
        for (const c of changes) {
          const t = tracks.find((x) => x.id === c.id && x.subjectId === subjectId);
          if (t) { t.sort = c.sort; n++; }
        }
        return n;
      },
    },
    lessons: {
      async listMeta(subjectId, opts) {
        if (seed.failLessons) throw new Error("db down");
        return lessons
          .filter((l) => l.subjectId === subjectId && (opts?.trackId === undefined || l.trackId === opts.trackId))
          .map((l) => ({ id: l.id, subjectId: l.subjectId, unitId: l.unitId, trackId: l.trackId, title: l.title, status: l.status, version: l.version, updatedAt: l.updatedAt }));
      },
      async byId(id) {
        if (seed.failLessons) throw new Error("db down");
        return lessons.find((l) => l.id === id) ?? null;
      },
      async listWithBody(subjectId) {
        if (seed.failLessons) throw new Error("db down");
        return lessons.filter((l) => l.subjectId === subjectId);
      },
    },
    summaries: {
      list: async (subjectId) => summaries.filter((s) => s.subjectId === subjectId),
      listIndex: async (subjectId) => summaries.filter((s) => s.subjectId === subjectId).map((s) => ({ unitId: s.unitId, trackId: s.trackId, status: s.status })),
      listCounts: async (subjectId) =>
        summaries.filter((s) => s.subjectId === subjectId).map((s) => ({ unitId: s.unitId, trackId: s.trackId, status: s.status, ...countSummaryBody(s.body) })),
      listSome: async (subjectId, { unitId, subjectLevel }) =>
        summaries.filter((s) => s.subjectId === subjectId && (s.unitId === null ? subjectLevel : s.unitId === unitId)),
      listWithUnitParts: async (subjectId) => summaries.filter((s) => s.subjectId === subjectId && s.unitId !== null && s.body.units != null),
      listGuest: async (subjectId) => summaries.filter((s) => s.subjectId === subjectId && s.status === "published"),
    },
  };
}


export const SUBJECT = "11111111-2222-4333-8444-555555555555";
export const OTHER_SUBJECT = "99999999-2222-4333-8444-555555555555";
export const UNITS: SummaryUnitRef[] = [
  { id: "u-a", parentId: null, no: null, title: "1장", sort: 1 },
  { id: "u-b", parentId: "u-a", no: null, title: "가 절", sort: 1 },
  { id: "u-c", parentId: "u-a", no: null, title: "나 절", sort: 2 },
];

/** 쓰기 포트 가짜: 편집 가능한 과목 목록과 호출 기록. 반입은 만든 레슨을 기억해 두 번째부터 update 로 답한다 */
export function fakeContentDeps(user: CurrentUser | null, seed: { editable?: string[]; tracks?: Track[]; lessons?: Lesson[]; summaries?: KeywordSummary[]; checks?: { lessonId: string; ord: number; question: Record<string, unknown> }[]; conflictOnSave?: boolean } = {}) {
  const editable = new Set(seed.editable ?? [SUBJECT]);
  const imported: LessonImportInput[] = [];
  const summarySaves: { subjectId: string; trackId: string | null; status: string; body: Record<string, unknown> }[] = [];
  const unitSaves: Parameters<ContentRepo["saveUnitSummaries"]>[0][] = [];
  const content: ContentRepo = {
    canEdit: async (id) => editable.has(id),
    importLesson: async (input) => {
      const n = imported.filter((x) => x.unitId === input.unitId && x.trackId === input.trackId && !x.dryRun).length;
      imported.push(input);
      return { ok: true, data: { lessonId: "l-new", action: n > 0 ? "update" : "create", version: n + 1, checks: { add: input.questions.length, keep: 0, detach: 0, delete: 0 }, progressTrimmed: 0 } };
    },
    upsertSummary: async (input) => {
      summarySaves.push(input);
      return { ok: true, data: { action: "create", id: "y-new" } };
    },
    saveUnitSummaries: async (input) => {
      if (seed.conflictOnSave) return { ok: false, error: "읽은 뒤 요약이 바뀌었습니다. 다시 check 하세요", code: "conflict" };
      unitSaves.push(input);
      return { ok: true, data: { saved: input.rows.length } };
    },
    listLessons: async (subjectId) => (seed.lessons ?? []).filter((l) => l.subjectId === subjectId),
    listChecks: async () => seed.checks ?? [],
  };
  const deps: ContentDeps = { ...fakeDeps(user, seed), units: { list: async () => UNITS }, content };
  return { deps, imported, summarySaves, unitSaves, editable };
}
