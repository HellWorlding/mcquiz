/**
 * 풀이 화면 스냅샷 (순수). 뒤로가기·새로고침으로 화면이 다시 조립돼도 그 자리에서 이어 풀게
 * 탭 저장소(sessionStorage)에 진행 상태를 적어 둔다 (D-021). 여기는 순수 부분(키·해시·파싱·정리 계산)만,
 * 저장소 읽기·쓰기는 ui/snapshot-store.ts 에 있다.
 *
 * 키 = "mcquiz.quiz." + (세션이 있으면 "s-<세션id>", 없으면 "k-<퀴즈키>") + "." + 문항 id 목록 해시.
 * 목록이 다르면 키가 달라 복구하지 않는다. 세션이 생기면 퀴즈키 쪽 스냅샷은 지운다
 * (그래야 같은 주소로 새 퀴즈를 시작했을 때 옛 상태가 끼어들지 않는다). 단 주소로 연 화면은 세션 id 를 담은 사본을
 * 퀴즈키 쪽에 다시 적는다 — 쓸지는 acceptAddressSnapshot 이 seed 로 가린다 (D-026).
 */
import { hashString } from "./shuffle";
import { selectedOrdsOf } from "./runner";
import { parseUnsent, type UnsentAttempt } from "./unsent-attempts";

export const SNAPSHOT_PREFIX = "mcquiz.quiz.";
export const SNAPSHOT_MAX = 5;
const VERSION = 1;

/** selectedOrds = 고른 선지(원래 ord). 옛 스냅샷의 selectedOrd 하나도 읽는다. recordKey = 응답을 아직 받지 못한 자기 기록의 키 */
export type SnapshotAnswer = { selectedOrds: number[]; isCorrect: boolean | null; confused: boolean; attemptId: string | null; recordKey?: string };

export type QuizSnapshot = {
  v: typeof VERSION;
  savedAt: number;
  listHash: string;
  sessionId: string | null;
  idx: number;
  answers: Record<string, SnapshotAnswer>;
  elapsed: Record<string, number>;
  dismissed: string[];
  finished: boolean;
  /** 선지 셔플 seed (복원할 때 같은 선지 순서) */
  salt: number;
  /** 지운 선지 "문항id:선지ord" (소거법 표시도 복원) */
  struck: string[];
  /** 보내지 못한 풀이 기록 (새로고침 뒤 다시 보낸다). 없으면 빈 줄 */
  unsent?: UnsentAttempt[];
};

/** 문항 id 목록 해시 (순서까지 같아야 같다) */
export function listHashOf(ids: readonly string[]): string {
  return `${ids.length}-${hashString(ids.join(",")).toString(36)}`;
}

/** 스냅샷 키. 세션이 있으면 세션 기준 (주소가 ?subject= → /quiz/<세션> 으로 바뀌어도 같은 키) */
export function snapshotKey(base: { sessionId: string | null; quizKey: string }, ids: readonly string[]): string {
  const head = base.sessionId ? `s-${base.sessionId}` : `k-${base.quizKey}`;
  return `${SNAPSHOT_PREFIX}${head}.${listHashOf(ids)}`;
}

/**
 * D-026: 주소 키(k-) 스냅샷을 이 화면에 써도 되는지.
 * 세션이 생긴 뒤에도 주소 키에 사본(sessionId 포함)을 남겨, 첫 저장과 새로고침이 겹쳐 주소가 아직 ?subject=…&seed= 일 때도
 * 같은 세션·자리로 이어 간다. 다만 그 사본은 같은 seed 로 다시 열었을 때만 쓴다 — seed 없이 같은 주소로 새로 시작하면
 * (seed 가 새로 생겨 달라진다) 옛 상태가 끼어들지 않는다. 세션이 없는 스냅샷은 예전처럼 그대로 쓴다.
 */
export function acceptAddressSnapshot(snap: QuizSnapshot | null, seed: number): QuizSnapshot | null {
  if (!snap) return null;
  return snap.sessionId && snap.salt !== seed ? null : snap;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** 저장된 글 → 스냅샷. 모양이 틀리거나 목록 해시가 다르면 null */
export function parseSnapshot(raw: string | null, listHash: string, questionCount: number): QuizSnapshot | null {
  if (!raw) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(x) || x.v !== VERSION || x.listHash !== listHash) return null;
  if (!isNum(x.idx) || !isNum(x.salt) || !isNum(x.savedAt) || typeof x.finished !== "boolean") return null;
  if (!isObj(x.answers) || !isObj(x.elapsed) || !Array.isArray(x.dismissed)) return null;
  if (x.sessionId !== null && typeof x.sessionId !== "string") return null;
  const answers: Record<string, SnapshotAnswer> = {};
  for (const [qid, a] of Object.entries(x.answers)) {
    if (!isObj(a)) continue;
    answers[qid] = {
      selectedOrds: selectedOrdsOf(a),
      isCorrect: typeof a.isCorrect === "boolean" ? a.isCorrect : null,
      confused: a.confused === true,
      attemptId: typeof a.attemptId === "string" ? a.attemptId : null,
      ...(typeof a.recordKey === "string" && a.recordKey ? { recordKey: a.recordKey } : {}),
    };
  }
  const elapsed: Record<string, number> = {};
  for (const [qid, s] of Object.entries(x.elapsed)) if (isNum(s) && s >= 0) elapsed[qid] = s;
  const unsent = parseUnsent(x.unsent);
  const idx = Math.min(Math.max(0, Math.floor(x.idx)), Math.max(0, questionCount - 1));
  return {
    v: VERSION,
    savedAt: x.savedAt,
    listHash,
    sessionId: x.sessionId,
    idx,
    answers,
    elapsed,
    dismissed: x.dismissed.filter((d): d is string => typeof d === "string"),
    finished: x.finished,
    salt: x.salt,
    struck: Array.isArray(x.struck) ? x.struck.filter((d): d is string => typeof d === "string") : [],
    ...(unsent.length > 0 ? { unsent } : {}),
  };
}

/** 오래된 것부터 지울 키 (최대 max 개만 남긴다). entries 는 우리 접두어 키만 */
export function keysToPrune(entries: { key: string; savedAt: number }[], max = SNAPSHOT_MAX): string[] {
  if (entries.length <= max) return [];
  return [...entries]
    .sort((a, b) => a.savedAt - b.savedAt)
    .slice(0, entries.length - max)
    .map((e) => e.key);
}

/** 저장된 글의 savedAt (읽지 못하면 0 → 가장 먼저 지운다) */
export function savedAtOf(raw: string | null): number {
  try {
    const v = JSON.parse(raw ?? "null") as { savedAt?: unknown } | null;
    return v && isNum(v.savedAt) ? v.savedAt : 0;
  } catch {
    return 0;
  }
}
