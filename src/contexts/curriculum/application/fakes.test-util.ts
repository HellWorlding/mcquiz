import type { CurrentUser } from "@/contexts/access";
import type { Lesson, KeywordSummary, Track } from "../domain/lesson";
import type { CurriculumDeps } from "./ports";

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
    },
    summaries: { list: async (subjectId) => summaries.filter((s) => s.subjectId === subjectId) },
  };
}
