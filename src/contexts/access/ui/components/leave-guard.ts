/** 나가기 전에 확인을 받는 화면 (2026-12-30 결정 "하다가 홈화면 누르면 홈화면으로 가시겠습니까").
 *  경로로 정하지 않는다. 풀이 컴포넌트가 실제로 푸는 동안에만 <html data-leave-guard="quiz|exam"> 을 붙이고(learning 의 QuizRunner·ExamRunner),
 *  머리 줄은 누르는 순간 그 값을 읽는다 — 결과·잠김·빈 목록·오류 화면과 레슨은 붙이지 않으므로 묻지 않는다.
 *  quiz: 문제 풀기(게스트는 저장 없음). exam: 모의고사 응시 — 나가 있어도 시간이 흐른다. */
export type LeaveKind = "quiz" | "exam";

export function parseLeaveGuard(value: string | null | undefined): LeaveKind | null {
  return value === "quiz" || value === "exam" ? value : null;
}

/** 확인 없이 지나가야 하는 클릭: 새 탭·창·다운로드처럼 지금 화면을 떠나지 않는 것 */
export function keepsPage(e: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}
