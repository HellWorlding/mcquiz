/**
 * 오류 화면의 순수 규칙 (시계·브라우저 값은 부르는 쪽이 넘긴다).
 * 503 은 "서버가 늦다" 가 아니라 "연결이 안 된다" 를 정직하게 알릴 수 있을 때만 쓴다: 운영에서는 서버 오류가 오류 코드(digest)만 달고 오므로
 * 화면에서 500 과 503 을 가를 수 없다. 그래서 브라우저가 오프라인이거나 요청이 네트워크 단계에서 실패한 경우만 503 으로 본다.
 */

/** 503 화면의 자동 재시도 간격과 횟수 (2026-12-29 시안: 12초, 세 번) */
export const RETRY_EVERY_MS = 12_000;
export const RETRY_MAX = 3;

/** fetch 가 네트워크 단계에서 실패할 때 브라우저마다 다른 메시지 (Chrome·Safari·Firefox·React Native 계열) */
const NETWORK_FAILURE = /failed to fetch|load failed|networkerror|network request failed/i;

/** 이 오류를 503(연결 안 됨) 으로 보일까. 서버가 던진 오류(digest 만 있음)·청크 로딩 실패는 500 쪽(새로고침)이다 */
export function isUnavailable(error: unknown, online: boolean): boolean {
  if (!online) return true;
  if (!(error instanceof Error)) return false;
  return error.name === "TypeError" && NETWORK_FAILURE.test(error.message);
}

/** 지금까지의 자동 시도. 오류 화면은 다시 시도가 실패할 때마다 새로 그려지므로 횟수는 화면 밖에 둔다 */
export type RetryLog = { tries: number; lastAt: number | null };

/** 새로 뜬 503 화면이 이어서 셀 시도 수. 마지막 자동 시도에서 간격의 두 배 넘게 지났으면 새 장애로 보고 0 부터 센다 */
export function triesSoFar(log: RetryLog, now: number): number {
  if (log.lastAt === null || now - log.lastAt > RETRY_EVERY_MS * 2) return 0;
  return log.tries;
}

/** 다음 자동 시도까지 남은 초 (올림, 0 이면 지금 시도) */
export function secondsLeft(startedAt: number, now: number): number {
  return Math.max(0, Math.ceil((RETRY_EVERY_MS - (now - startedAt)) / 1000));
}

/** 403 화면에 보일 계정: 아이디 앞 세 글자까지만, 도메인은 숨긴다. 전체 이메일은 보이지 않는다 */
export function maskEmail(email: string | null | undefined): string | null {
  const at = email?.indexOf("@") ?? -1;
  if (!email || at < 1) return null;
  const local = email.slice(0, at);
  return `${local.slice(0, 3)}${local.length > 3 ? "…" : ""}@…`;
}
