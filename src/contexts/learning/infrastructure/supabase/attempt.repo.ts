import type { Db } from "@/shared/db/types";
import { allRows } from "@/shared/paginate";
import type { AttemptRepo } from "../../application/ports";

export function attemptRepo(db: Db): AttemptRepo {
  const t = () => db.schema("learning").from("attempts");
  return {
    // 사용자는 세션(auth.uid)으로 정해진다. a.userId 는 가짜 포트·호출자 확인용
    async record(a) {
      const { data, error } = await db.schema("learning").rpc("record_attempt", { p_question: a.questionId, p_ords: a.selectedOrds, p_confused: a.confused, p_elapsed_sec: a.elapsedSec ?? undefined });
      if (error) throw new Error(error.message);
      return data;
    },
    async setConfused(attemptId, userId, confused) {
      const { error } = await t().update({ confused }).eq("id", attemptId).eq("user_id", userId);
      if (error) throw new Error(error.message);
    },
    // 고른 선지는 같은 select 에 끼워 읽는다 (풀이마다 따로 읽지 않는다, §7-4)
    async listForQuestions(userId, questionIds) {
      const out: Awaited<ReturnType<AttemptRepo["listForQuestions"]>> = [];
      for (let i = 0; i < questionIds.length; i += 100) {
        const chunk = questionIds.slice(i, i + 100);
        const rows = await allRows((f, to) => t().select("id, question_id, is_correct, confused, elapsed_sec, created_at, attempt_choices(ord)").eq("user_id", userId).in("question_id", chunk).order("created_at").order("id").range(f, to));
        for (const r of rows) out.push({ id: r.id, questionId: r.question_id, selectedOrds: r.attempt_choices.map((c) => c.ord).sort((x, y) => x - y), isCorrect: r.is_correct, confused: r.confused, elapsedSec: r.elapsed_sec, createdAt: r.created_at });
      }
      return out;
    },
  };
}
