/**
 * 옛 주소 모양 알아보기 (순수, 주소 2/4). proxy 가 모든 요청에서 부르므로 DB·다른 모듈 없이 글자 검사만 한다.
 * 옛 모양만 잡는다 — 지금 주소의 id 칸(키워드가 아직 빈 단원·레슨)은 잡지 않는다:
 *   /subjects/<과목>                                     (옛 과목 화면)
 *   /learn/<모드>?cat=<대분류 id | none>                  (옛 대분류 화면)
 *   /learn/<모드>/<uuid>                                 (옛 과목 화면, 또는 키워드가 빈 대분류의 id 칸 — 과목 먼저 본다)
 *   /learn/<모드>/<uuid>/print · /lesson/<레슨 id> · /unit/<단원 id>
 * 키워드는 uuid 모양일 수 없으므로(DB 검사) 셋째 칸의 uuid 는 늘 id 다.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES: readonly string[] = ["roadmap", "summary", "practice", "exam"];
type Mode = "roadmap" | "summary" | "practice" | "exam";

/** 옛 uuid 주소에서 과목 id 뒤에 오던 칸 */
export const OLD_TAILS: readonly string[] = ["print", "lesson", "unit"];

export type OldForm =
  | { kind: "subjects"; segment: string }
  | { kind: "category"; mode: Mode; cat: string }
  | { kind: "subject"; mode: Mode; id: string; rest: string[] };

/** 옛 주소를 판정해 진짜 308 을 줄 내부 처리기 (proxy 만 부른다) */
export const ADDRESS_DECISION_PATH = "/api/learn/address";
/** proxy 의 내부 호출 표시. 이 머리글이 있는 처리기 요청은 proxy 가 세션을 다시 만지지 않는다(이미 갱신한 쿠키를 그대로 넘긴다) */
export const ADDRESS_DECISION_HEADER = "x-mcquiz-address-decision";
/** 없는 주소로 보일 때 다시 쓰는 경로: 어떤 라우트에도 맞지 않아 앱의 404 화면이 404 상태로 나온다 */
export const MISSING_PATH = "/__address-not-found";

export function oldFormOf(pathname: string, search: URLSearchParams): OldForm | null {
  if (!pathname.startsWith("/learn/") && !pathname.startsWith("/subjects/")) return null;
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "subjects") return parts.length === 2 ? { kind: "subjects", segment: parts[1] } : null;
  if (!MODES.includes(parts[1])) return null;
  const mode = parts[1] as Mode;
  if (parts.length === 2) {
    const cat = search.get("cat");
    return cat ? { kind: "category", mode, cat } : null;
  }
  if (!UUID.test(parts[2])) return null;
  const rest = parts.slice(3);
  if (rest.length > 0 && !OLD_TAILS.includes(rest[0])) return null;
  return { kind: "subject", mode, id: parts[2], rest };
}

/** 화면 이동 중의 RSC 요청·미리 불러오기는 잡지 않는다(그 길은 화면 안의 넘김이 처리한다) — 문서 요청만 */
export function isDocumentRequest(method: string, headers: { get(name: string): string | null }): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (headers.get("rsc") === "1" || headers.get("next-router-prefetch") || headers.get("next-router-segment-prefetch")) return false;
  const purpose = `${headers.get("purpose") ?? ""},${headers.get("sec-purpose") ?? ""}`.toLowerCase();
  return !purpose.split(/[;,]/).some((p) => p.trim() === "prefetch");
}

/** 처리기가 proxy 에 돌려주는 판정 */
export type OldAddressDecision = { action: "redirect"; location: string; status: 307 | 308 } | { action: "missing" } | { action: "next" };

/**
 * 판정을 묻지 않고 화면에 맡길 옛 주소: 로드맵(레슨 표는 로그인 전용)의 게스트 요청. 화면이 받은 주소 그대로 로그인으로 보낸다 —
 * 공개·제한·없는 과목 id 가 모두 같은 길이라 있는지 드러나지 않는다(팀장 결정 12-30)
 */
export const leaveToPage = (form: OldForm, loggedIn: boolean): boolean => !loggedIn && form.kind !== "subjects" && form.mode === "roadmap";

/**
 * 판정 처리기를 부를 origin: 앱 자신의 호스트일 때만(대표 도메인 또는 로컬 개발·e2e). 그 밖의 Host 머리글은 믿지 않고 null(화면에 맡긴다).
 * 주소 고정용 환경변수(사이트 URL)는 앱에 없어 proxy 의 대표 도메인 규칙(NEXT_PUBLIC_CANONICAL_HOST)을 쓴다
 */
export function selfOrigin(url: { protocol: string; hostname: string; port: string }, canonicalHost: string): string | null {
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.hostname !== canonicalHost && !local) return null;
  const protocol = local ? url.protocol : "https:";
  return `${protocol}//${url.hostname}${local && url.port ? `:${url.port}` : ""}`;
}
