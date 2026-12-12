import { err, ok, type Result } from "@/shared/result";
import { assembleSummaryView, type SummaryUnitRef, type SummaryView } from "../domain/summary";
import type { CurriculumDeps } from "./ports";

/** 키워드 요약 화면: 과목의 요약 행과 트랙을 읽어 한 화면으로 모은다. 게시 거름·과목 권한은 RLS 가 한다 */
export async function getSummaryView(deps: CurriculumDeps, input: { subjectId: string; units: SummaryUnitRef[] }): Promise<Result<SummaryView>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  try {
    const [rows, tracks] = await Promise.all([deps.summaries.list(input.subjectId), deps.tracks.list(input.subjectId)]);
    return ok(assembleSummaryView(rows, input.units, tracks));
  } catch (e) {
    return err(`요약을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
}
