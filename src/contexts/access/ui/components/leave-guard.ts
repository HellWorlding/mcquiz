/** 나가기 전에 확인을 받는 화면 (2026-12-30 결정 "하다가 홈화면 누르면 홈화면으로 가시겠습니까").
 *  quiz: 문제 풀기(/quiz) — 답은 고를 때마다 저장(게스트는 저장 없음).
 *  exam: 모의고사 응시(/exam/<id>, 결과·시작 화면 제외) — 나가 있어도 시간이 흐른다.
 *  레슨은 읽은 쪽·개념 확인 답이 그때그때 기록되어 잃는 것이 없으므로 묻지 않는다. */
export type LeaveKind = "quiz" | "exam";

export function leaveKind(pathname: string | null): LeaveKind | null {
  if (!pathname) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === "/quiz") return "quiz";
  const exam = /^\/exam\/([^/]+)$/.exec(path);
  if (exam && exam[1] !== "start") return "exam";
  return null;
}

/** 풀이 화면이 "지금은 묻지 마" 를 걸었는가: 문제 결과 화면·끝난 응시는 <html data-leave-guard="off"> 를 붙인다 (누르는 순간에 본다) */
export function guardOff(root: { dataset: DOMStringMap }): boolean {
  return root.dataset.leaveGuard === "off";
}

/** 확인 없이 지나가야 하는 클릭: 새 탭·창·다운로드처럼 지금 화면을 떠나지 않는 것 */
export function keepsPage(e: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}
