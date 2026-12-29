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

/**
 * 한 장애 안의 시도 기록. 오류 화면은 다시 시도가 실패할 때마다 새로 그려지므로 기록은 화면 밖에 둔다.
 * tries: 시작한 시도 수, pendingSince: 결과를 아직 모르는 시도를 시작한 시각, failedAt: 마지막으로 실패를 확인한(화면이 다시 뜬) 시각.
 */
export type RetryLog = { tries: number; pendingSince: number | null; failedAt: number | null };
export const EMPTY_RETRY_LOG: RetryLog = { tries: 0, pendingSince: null, failedAt: null };

/**
 * 결과를 기다리던 시도는 이만큼 지나도 "실패해서 다시 뜬 것" 으로 본다 — 느리게 실패해도 횟수를 이어 센다.
 * 시도가 성공한 뒤 이 안에 새 장애가 오면 남은 자동 시도가 줄 뿐이다(덜 시도하는 쪽으로 틀린다).
 */
export const RETRY_PENDING_MAX_MS = 10 * 60_000;

/** 503 화면이 뜰 때. 기다리던 시도가 있으면 그 시도가 실패한 것: 실패 시각을 적고 횟수를 잇는다. 방금 실패한 화면이 다시 그려진 것도 잇는다. 아니면 새 장애 */
export function onSceneShown(log: RetryLog, now: number): RetryLog {
  if (log.pendingSince !== null && now - log.pendingSince <= RETRY_PENDING_MAX_MS) return { tries: log.tries, pendingSince: null, failedAt: now };
  if (log.pendingSince === null && log.failedAt !== null && now - log.failedAt <= RETRY_EVERY_MS * 2) return { ...log };
  return EMPTY_RETRY_LOG;
}

/** 시도를 시작할 때 (자동·연결 복구·손으로). 손으로 누른 시도는 새로 센다 */
export function onRetryStart(log: RetryLog, now: number, manual = false): RetryLog {
  const base = manual ? EMPTY_RETRY_LOG : log;
  return { tries: base.tries + 1, pendingSince: now, failedAt: base.failedAt };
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
