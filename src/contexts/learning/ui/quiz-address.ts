/**
 * 풀이 세션 주소 (주소 4/4): `/quiz/<세션 uuid>`. 옛 주소 `/quiz?session=<id>` 는 proxy 가 308 로 넘긴다.
 * proxy·풀이 화면·과목 화면이 함께 쓰므로 DB·다른 모듈 없이 글자 검사만 한다 (server-only 아님).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isSessionId = (s: string | null | undefined): s is string => !!s && UUID.test(s);

/** 세션 주소 */
export const quizSessionHref = (sessionId: string): string => `/quiz/${sessionId}`;

/** 주소 경로·쿼리에서 세션 id: `/quiz/<uuid>` 또는 옛 `/quiz?session=<id>`. 아니면 null */
export function sessionIdOfAddress(pathname: string | null, search: { get(name: string): string | null } | null): string | null {
  const m = pathname?.match(/^\/quiz\/([^/]+)\/?$/);
  if (m) return isSessionId(m[1]) ? m[1] : null;
  return pathname === "/quiz" ? (search?.get("session") || null) : null;
}

/** 옛 세션 주소 `/quiz?session=<uuid>&…` → 새 주소 `/quiz/<uuid>?…`(다른 쿼리는 그대로). 옛 모양이 아니면 null */
export function oldQuizSessionTarget(pathname: string, search: URLSearchParams): string | null {
  if (pathname !== "/quiz") return null;
  const id = search.get("session");
  if (!isSessionId(id)) return null;
  const rest = new URLSearchParams(search);
  rest.delete("session");
  const qs = rest.toString();
  return `${quizSessionHref(id)}${qs ? `?${qs}` : ""}`;
}

/** `/quiz/<…>` 인데 세션 주소 모양(uuid)이 아니다 → proxy 가 앱의 404 로 다시 쓴다(상태 404) */
export const isBadQuizSessionPath = (pathname: string): boolean => pathname.startsWith("/quiz/") && sessionIdOfAddress(pathname, null) === null;

/**
 * 단원의 "남은 문항 풀기" 주소: 그 단원(하위 포함)에서 풀이 수가 rounds 이하인 문항만 (under = rounds+1).
 * 문항 id 는 주소에 넣지 않는다 — 서버가 내 풀이 기록으로 거른다. 개념 확인 문항은 회독 집계에 없으므로 넣지 않는다.
 */
export function remainingRoundHref(subjectId: string, unitId: string, rounds: number): string {
  const p = new URLSearchParams({ subject: subjectId, units: unitId, count: "all", order: "seq", under: String(rounds + 1) });
  return `/quiz?${p.toString()}`;
}
