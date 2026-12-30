import { categoryHref, categorySegment, isUuid, modeHref, subjectHref, type LearningMode, type ModeStep } from "@/contexts/catalog";
import { summaryUnitParam } from "@/contexts/curriculum";

/**
 * 키워드 주소 라우트의 넘김 판단 (순수, 주소 2/4). DB 를 읽는 쪽은 locate.ts·ModeStepPage.tsx.
 *
 * 넘김 응답에 대해 (Next 16.4.5 확인): 과목 화면·모드 목록은 loading.tsx 경계 안에 있어 HTML 껍데기가 먼저 나간다.
 * 그 뒤에 permanentRedirect 를 던지면 Next 는 상태 코드를 바꿀 수 없어 200 + `<meta http-equiv="refresh" content="0;url=…">`
 * (+ RSC 의 클라이언트 넘김)으로 넘긴다(next/dist/server/app-render/make-get-server-inserted-html.js). 껍데기 전에 던질 때만 진짜 308 이다.
 * 동작은 같다(브라우저는 곧바로 새 주소로 간다). 진짜 308 이 필요하면 proxy 에서 옛 모양(uuid 칸·?cat=·/unit/·/lesson/)을 넘김 전용 라우트 처리기로 보내야 한다.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

export const firstParam = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** 받은 query 를 그대로 다시 쓴다 (drop 은 뺀다). 비면 "" */
export function queryOf(sp: SearchParams, drop: readonly string[] = []): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v === undefined || drop.includes(k)) continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** 칸을 다시 붙인 지금 요청 주소 (로그인 뒤 돌아올 곳, 넘김 고리 막기) */
export const requestPath = (mode: LearningMode, segments: readonly string[], query = ""): string =>
  `/learn/${mode}/${segments.map(encodeURIComponent).join("/")}${query}`;

/** 넘길 곳이 지금 주소와 같으면 넘기지 않는다(고리). 부르는 쪽은 null 이면 404 로 끝낸다 */
export const movedTo = (target: string, current: string): string | null => (target === current ? null : target);

/** 옛 uuid 주소 `/learn/<모드>/<과목 id>` 뒤에 오던 칸 */
const OLD_TAILS: readonly string[] = ["print", "lesson", "unit"];

/**
 * 옛 uuid 주소의 꼬리 → 넘길 곳의 종류. null = 옛 모양이 아니다(첫 칸이 uuid 가 아니거나, 둘째 칸이 보통 과목 칸 → 새 주소로 다룬다).
 * missing = 옛 모양이지만 넘길 곳이 없다(404).
 */
export type OldTail =
  | { kind: "subject" }
  | { kind: "print" }
  | { kind: "lesson"; id: string }
  | { kind: "unit"; id: string; drop: readonly string[] }
  | { kind: "missing" };

export function oldTailOf(mode: LearningMode, first: string, rest: readonly string[], sp: SearchParams): OldTail | null {
  if (!isUuid(first)) return null;
  if (rest.length > 0 && !OLD_TAILS.includes(rest[0])) return null;
  const [head, arg, ...more] = rest;
  if (head === undefined) {
    // 요약의 옛 ?unit=<단원 id> 는 강 화면으로
    const legacyUnit = mode === "summary" ? summaryUnitParam(sp.unit) : null;
    return legacyUnit ? { kind: "unit", id: legacyUnit, drop: ["unit"] } : { kind: "subject" };
  }
  if (head === "print" && arg === undefined) return { kind: "print" };
  if (arg === undefined || more.length > 0) return { kind: "missing" };
  if (mode === "roadmap" && head === "lesson") return { kind: "lesson", id: arg };
  if (mode === "summary" && head === "unit") return { kind: "unit", id: arg.toLowerCase(), drop: [] };
  return { kind: "missing" };
}

/** 단원 칸이 비었으면(단원을 못 찾음) 넘기지 않는다 — 짧은 주소로 다시 오는 고리를 막는다 */
export const withUnits = (segments: readonly string[]): readonly string[] | null => (segments.length > 0 ? segments : null);

/**
 * 모드 목록에서 넘길 곳. null = 그 자리에서 그린다, "missing" = 없는 대분류(부르는 쪽이 옛 키워드를 찾고 404).
 * - /learn/<모드> (칸도 옛 ?cat= 도 없음): 대분류가 하나뿐이어도 넘기지 않는다 — 보이는 대분류는 사람·숨김마다 달라 영구 넘김(308)이 되면 안 된다.
 *   과목이 하나뿐이면 예전처럼 과목 화면으로 307.
 * - 옛 ?cat= 이나 지금 칸이 아닌 대분류 칸(id·none): 지금 칸으로 308.
 */
export function modeStepTarget(
  mode: LearningMode,
  input: { segment?: string; legacy?: string; editing: boolean; sp: SearchParams },
  step: ModeStep,
): { to: string; permanent: boolean } | "missing" | null {
  const cat = input.segment ?? input.legacy;
  if (step.kind === "missing") return input.editing && cat ? { to: `${modeHref(mode)}?edit=hide`, permanent: false } : "missing";
  if (step.kind === "subject") return { to: `${subjectHref(mode, step.address)}${queryOf(input.sp, ["cat"])}`, permanent: false };
  if (step.kind === "subjects" && cat !== undefined && (input.legacy !== undefined || cat !== categorySegment(step.category))) {
    return { to: `${categoryHref(mode, step.category)}${queryOf(input.sp, ["cat"])}`, permanent: true };
  }
  return null;
}
