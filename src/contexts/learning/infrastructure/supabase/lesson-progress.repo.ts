import type { Db } from "@/shared/db/types";
import type { Database } from "@/shared/db/database.types";
import type { CompletionReason, LessonProgress } from "../../domain/lesson-progress";
import type { LessonProgressRepo } from "../../application/ports";

type Row = Database["learning"]["Tables"]["lesson_progress"]["Row"];

const toProgress = (r: Row): LessonProgress => ({
  lessonId: r.lesson_id,
  subjectId: r.subject_id,
  lastPage: r.last_page,
  maxPage: r.max_page,
  pageCount: r.page_count,
  checkRounds: r.check_rounds,
  completedAt: r.completed_at,
  completedReason: r.completed_reason as CompletionReason | null,
});

/** 읽기는 표(RLS: 본인), 쓰기는 definer 함수 두 개로만 한다 */
export function lessonProgressRepo(db: Db): LessonProgressRepo {
  const learning = () => db.schema("learning");
  return {
    async recordPage(lessonId, page, pageCount) {
      const { data, error } = await learning().rpc("record_lesson_page", { p_lesson: lessonId, p_page: page, p_page_count: pageCount });
      if (error || !data) throw new Error(error?.message ?? "no_data");
      return toProgress(data);
    },
    async finishCheckRound(lessonId) {
      const { data, error } = await learning().rpc("finish_check_round", { p_lesson: lessonId });
      if (error || !data) throw new Error(error?.message ?? "no_data");
      return toProgress(data);
    },
    async listBySubject(userId, subjectId) {
      const { data, error } = await learning().from("lesson_progress").select("*").eq("user_id", userId).eq("subject_id", subjectId);
      if (error) throw new Error(error.message);
      return (data ?? []).map(toProgress);
    },
    async latest(userId) {
      const { data, error } = await learning().from("lesson_progress").select("lesson_id, subject_id, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(1);
      if (error) throw new Error(error.message);
      const r = data?.[0];
      return r ? { lessonId: r.lesson_id, subjectId: r.subject_id, updatedAt: r.updated_at } : null;
    },
  };
}
