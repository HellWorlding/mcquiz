import type { CurrentUser } from "@/contexts/access";
import type { Lesson, KeywordSummary, Track } from "../domain/lesson";
import type { CurriculumDeps } from "./ports";

export const learner: CurrentUser = { id: "user", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

/** 인메모리 가짜 포트. RLS 대신 "보이는 과목" 목록으로 거른다 (게시 거름은 seed 에서 이미 걸러졌다고 본다) */
export function fakeDeps(user: CurrentUser | null, seed: { tracks?: Track[]; lessons?: Lesson[]; summaries?: KeywordSummary[]; failLessons?: boolean } = {}): CurriculumDeps {
  const tracks = [...(seed.tracks ?? [])];
  const lessons = [...(seed.lessons ?? [])];
  const summaries = [...(seed.summaries ?? [])];
  return {
    user,
    tracks: { list: async (subjectId) => tracks.filter((t) => t.subjectId === subjectId) },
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
