import { err, ok, type Result } from "@/shared/result";
import type { LearningDeps } from "./ports";

/**
 * 문항별 "내 풀이 기록이 있는가". 풀이(attempts)·표시(marks)·메모(notes)·모의고사 답안(exam_answers) 중 하나라도 있으면 true.
 * 게스트는 전부 false. 읽기 전용.
 */
export async function hasRecords(deps: LearningDeps, questionIds: string[]): Promise<Result<Record<string, boolean>>> {
  const ids = [...new Set(questionIds)];
  const out: Record<string, boolean> = {};
  if (ids.length === 0) return ok(out);
  if (!deps.user) {
    for (const id of ids) out[id] = false;
    return ok(out);
  }
  try {
    const recorded = await deps.stats.recordedQuestionIds(ids);
    for (const id of ids) out[id] = recorded.has(id);
    return ok(out);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}
