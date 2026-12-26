import type { Db } from "@/shared/db/types";
import type { PracticeOverviewReadModel, StatsReadModel } from "../../application/ports";
import type { PracticeOverview } from "../../domain/practice-overview";

/** learning 스키마의 SQL 함수(읽기 모델). RLS 가 적용된 클라이언트로 호출한다 */
/** userId 는 service role(CLI) 에서만 효력이 있다 (learning.effective_user). 세션에서는 DB 가 auth.uid() 를 쓴다 */
export function statsReadModel(db: Db, userId: string | null = null): StatsReadModel {
  const s = () => db.schema("learning");
  const u = userId && /^[0-9a-f-]{36}$/i.test(userId) ? { p_user: userId } : {};
  return {
    async recordedQuestionIds(questionIds) {
      // RLS(본인만)에 더해, 지정 사용자(service role)로 불러도 그 사용자 것만 센다
      const found = new Set<string>();
      for (let i = 0; i < questionIds.length; i += 100) {
        const chunk = questionIds.slice(i, i + 100);
        for (const table of ["attempts", "marks", "notes"] as const) {
          let q = s().from(table).select("question_id").in("question_id", chunk);
          if (u.p_user) q = q.eq("user_id", u.p_user);
          const { data, error } = await q;
          if (error) throw new Error(error.message);
          for (const r of data ?? []) found.add(r.question_id);
        }
        let q = s().from("exam_answers").select("question_id, exam_sittings!inner(user_id)").in("question_id", chunk);
        if (u.p_user) q = q.eq("exam_sittings.user_id", u.p_user);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        for (const r of data ?? []) found.add(r.question_id);
      }
      return found;
    },
    async questionStats(subjectId) {
      const { data, error } = await s().rpc("question_stats", { p_subject: subjectId, ...u });
      if (error) throw new Error(error.message);
      return (data ?? [])
        .filter((r) => !!r.question_id)
        .map((r) => ({
          questionId: r.question_id,
          unitId: r.unit_id ?? null,
          setId: r.set_id ?? null,
          kind: r.kind === "check" ? "check" : "normal",
          tags: r.tags ?? [],
          topic: r.topic ?? null,
          difficulty: r.difficulty ?? null,
          trapTypes: r.trap_types ?? [],
          attemptCount: Number(r.attempt_count ?? 0),
          wrongCount: Number(r.wrong_count ?? 0),
          lastCorrect: r.last_correct ?? null,
          lastGradedAt: r.last_graded_at ?? null,
          wrongAfter: !!r.wrong_after,
          confusedAfter: !!r.confused_after,
          saved: !!r.saved,
          lastWeakAt: r.last_weak_at ?? null,
        }));
    },
    async unsolvedQuestions(subjectId) {
      const { data, error } = await s().rpc("unsolved_questions", { p_subject: subjectId, ...u });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ id: r.id, unitId: r.unit_id ?? null, setId: r.set_id ?? null, tags: r.tags ?? [] }));
    },
    async unitProgress(subjectId) {
      const { data, error } = await s().rpc("unit_progress", { p_subject: subjectId, ...u });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ sessionId: r.session_id, unitId: r.unit_id ?? null, covered: Number(r.covered), answered: Number(r.answered) }));
    },
    async unitAttemptCounts(subjectId) {
      const { data, error } = await s().rpc("unit_attempt_counts", { p_subject: subjectId, ...u });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ unitId: r.unit_id ?? null, attempts: Number(r.attempts), n: Number(r.n), nCorrect: Number(r.n_correct) }));
    },
    async unitRoundScores(subjectId) {
      const { data, error } = await s().rpc("unit_round_scores", { p_subject: subjectId, ...u });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ unitId: r.unit_id ?? null, roundNo: Number(r.round_no), n: Number(r.n), nCorrect: Number(r.n_correct) }));
    },
    async subjectActivity() {
      const { data, error } = await s().rpc("subject_activity", { ...u });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ subjectId: r.subject_id, weakCount: Number(r.weak_count), attemptCount: Number(r.attempt_count), lastAt: r.last_at ?? null }));
    },
  };
}

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v.filter((r) => r && typeof r === "object") as Row[]) : []);
const idOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** learning.practice_overview 의 JSON → 도메인 모양. 행 모양은 옛 RPC 들과 같다(옛 매핑과 같은 규칙으로 바꾼다) */
export function toPracticeOverview(data: unknown): PracticeOverview {
  const o = (data && typeof data === "object" ? data : {}) as Row;
  return {
    counts: rows(o.counts).map((r) => ({ unitId: idOrNull(r.unit_id), n: Number(r.n) })),
    attemptCounts: rows(o.attempt_counts).map((r) => ({ unitId: idOrNull(r.unit_id), attempts: Number(r.attempts), n: Number(r.n), nCorrect: Number(r.n_correct) })),
    roundScores: rows(o.round_scores).map((r) => ({ unitId: idOrNull(r.unit_id), roundNo: Number(r.round_no), n: Number(r.n), nCorrect: Number(r.n_correct) })),
    progress: rows(o.progress).map((r) => ({ sessionId: String(r.session_id), unitId: idOrNull(r.unit_id), covered: Number(r.covered), answered: Number(r.answered) })),
    sessions: rows(o.sessions).map((r) => ({ id: String(r.id), title: String(r.title ?? ""), position: Number(r.position), total: Number(r.total), updatedAt: String(r.updated_at) })),
    hiddenUnitIds: Array.isArray(o.hidden_unit_ids) ? o.hidden_unit_ids.filter((v): v is string => typeof v === "string") : [],
    signedIn: o.signed_in === true,
  };
}

/** 문제 풀기 과목 화면의 숫자 (SQL 한 번). 세션 클라이언트(RLS)로만 부른다 — 사용자는 DB 가 auth.uid() 로 정한다 */
export function practiceOverviewReadModel(db: Db): PracticeOverviewReadModel {
  return {
    async practiceOverview(subjectId) {
      const { data, error } = await db.schema("learning").rpc("practice_overview", { p_subject: subjectId });
      if (error) throw new Error(error.message);
      return toPracticeOverview(data);
    },
  };
}
