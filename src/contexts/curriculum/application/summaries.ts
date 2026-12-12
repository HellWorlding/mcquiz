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
    console.error("curriculum: 요약 읽기 실패", e instanceof Error ? e.message : e);
    return err("요약을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/**
 * 게스트(비로그인) 키워드 요약 화면: 공개 과목의 게시 요약만 DB 함수(guest_summaries)가 돌려준다. 거름은 SQL 안에서 끝난다.
 * 트랙 표는 anon 에 열려 있지 않으므로 트랙 순서 없이(기본 트랙 행이 있으면 그것, 없으면 첫 행의 트랙) 고른다
 */
export async function getGuestSummaryView(deps: Pick<CurriculumDeps, "summaries">, input: { subjectId: string; units: SummaryUnitRef[] }): Promise<Result<SummaryView>> {
  try {
    return ok(assembleSummaryView(await deps.summaries.listGuest(input.subjectId), input.units, []));
  } catch {
    return err("요약을 읽지 못했습니다.");
  }
}
