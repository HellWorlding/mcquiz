/**
 * 업로드 생성 지침 검증 (UG15) + 난이도 분포·개념별 목표 수 배분. 순수 함수.
 * 지침은 데이터다: 검증을 통과한 값만 별도 JSON 필드로 모델에 준다(시스템 지시에 잇지 않는다).
 * 1단계(관리자 대량 출제) 도메인에 같은 규칙이 없어 여기서 새로 둔다.
 */
import { failure, type AuthoringFailure } from "./failure";
import { CONTROL_CHARS } from "./markdown-safety";

export type BriefChoiceCount = 4 | 5;
export type BriefKind = "concept" | "memorize";
export type BriefDifficulty = "easy" | "medium" | "hard" | "very_hard";
/** 난이도별 비율(%) — 합 100, 정수 */
export type DifficultyMix = Partial<Record<BriefDifficulty, number>>;

export const BRIEF_LIMITS = { defaultCount: 10, maxCount: 30, unitNameMax: 40, noteMax: 200 } as const;
export const DEFAULT_DIFFICULTY_MIX: DifficultyMix = { medium: 70, hard: 30 };
const DIFFICULTY_ORDER: BriefDifficulty[] = ["easy", "medium", "hard", "very_hard"];

export type BriefInput = {
  choiceCount?: unknown; kind?: unknown; mix?: unknown; count?: unknown; unitName?: unknown; note?: unknown;
};
export type AuthoringBrief = {
  choiceCount: BriefChoiceCount; kind: BriefKind; mix: DifficultyMix; count: number;
  unitName: string | null; note: string | null;
};
export type BriefErrorCode = "choice_count" | "kind" | "mix" | "count" | "unit_name" | "note_length" | "control_chars" | "delimiter";
export type BriefResult = { ok: true; data: AuthoringBrief } | AuthoringFailure<BriefErrorCode>;

const fail = (code: BriefErrorCode, error: string): BriefResult => failure(code, error);
/** 데이터 칸을 깨려는 구분자: 코드 울타리·꺾쇠·중괄호·줄바꿈 */
const DELIMITERS = /```|[<>{}]|[\r\n]/;

function text(v: unknown, max: number, label: string, codeLen: BriefErrorCode): { ok: true; value: string | null } | BriefResult {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return fail(codeLen, `${label}은 글자여야 해요`);
  if (CONTROL_CHARS.test(v)) return fail("control_chars", `${label}에 쓸 수 없는 문자가 들어 있어요`);
  const t = v.trim();
  if (t === "") return { ok: true, value: null };
  if (DELIMITERS.test(t)) return fail("delimiter", `${label}에 쓸 수 없는 기호(< > { } 코드 울타리, 줄바꿈)가 있어요`);
  if ([...t].length > max) return fail(codeLen, `${label}은 ${max}자까지 쓸 수 있어요`);
  return { ok: true, value: t };
}

export function validateBrief(input: BriefInput): BriefResult {
  const cc = input.choiceCount ?? 4;
  if (cc !== 4 && cc !== 5) return fail("choice_count", "형식은 4지 또는 5지만 고를 수 있어요");
  const kind = input.kind ?? "concept";
  if (kind !== "concept" && kind !== "memorize") return fail("kind", "유형은 개념 또는 암기만 고를 수 있어요");
  const count = input.count ?? BRIEF_LIMITS.defaultCount;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > BRIEF_LIMITS.maxCount)
    return fail("count", `문항 수는 1~${BRIEF_LIMITS.maxCount}개까지예요`);
  const mix = normalizeMix(input.mix);
  if (!mix) return fail("mix", "난이도 비율은 0 이상 정수이고 합이 100이어야 해요");

  const unit = text(input.unitName, BRIEF_LIMITS.unitNameMax, "단원명", "unit_name");
  if ("ok" in unit && unit.ok === false) return unit as BriefResult;
  const note = text(input.note, BRIEF_LIMITS.noteMax, "자유 문장", "note_length");
  if ("ok" in note && note.ok === false) return note as BriefResult;
  return {
    ok: true,
    data: {
      choiceCount: cc, kind, mix, count,
      unitName: (unit as { value: string | null }).value,
      note: (note as { value: string | null }).value,
    },
  };
}

/** 없으면 기본(중 70·상 30). 알 수 없는 키·음수·소수·합≠100 은 null. 0% 항목은 뺀다 */
export function normalizeMix(mix: unknown): DifficultyMix | null {
  if (mix === undefined || mix === null) return { ...DEFAULT_DIFFICULTY_MIX };
  if (typeof mix !== "object" || Array.isArray(mix)) return null;
  const out: DifficultyMix = {};
  let sum = 0;
  for (const [k, v] of Object.entries(mix)) {
    if (!DIFFICULTY_ORDER.includes(k as BriefDifficulty)) return null;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) return null;
    if (v > 0) out[k as BriefDifficulty] = v;
    sum += v;
  }
  return sum === 100 ? out : null;
}

/** 최대잔여법: 가중치 비례로 total 을 정수 배분. 합 = total 항상. 동률은 앞쪽(입력 순서) 우선 */
export function apportion(weights: number[], total: number): number[] {
  const n = weights.length;
  if (n === 0 || total <= 0) return new Array<number>(n).fill(0);
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  const w = sum > 0 ? weights.map((x) => Math.max(0, x)) : weights.map(() => 1);
  const wsum = sum > 0 ? sum : n;
  const exact = w.map((x) => (x * total) / wsum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k++, left--) out[order[k % n].i] += 1;
  return out;
}

/** 문항 수를 난이도 비율대로 나눈다. 합 = count */
export function distributeDifficulty(count: number, mix: DifficultyMix = DEFAULT_DIFFICULTY_MIX): Record<BriefDifficulty, number> {
  const keys = DIFFICULTY_ORDER.filter((d) => (mix[d] ?? 0) > 0);
  const parts = apportion(keys.map((d) => mix[d] ?? 0), count);
  const out: Record<BriefDifficulty, number> = { easy: 0, medium: 0, hard: 0, very_hard: 0 };
  keys.forEach((d, i) => (out[d] = parts[i]));
  return out;
}

export type ConceptTarget = { conceptId: string; weight: number };
export type ConceptAllocation = { conceptId: string; target: number; difficulty: Record<BriefDifficulty, number> };

/**
 * 개념별 목표 문항 수 배분. 합 = count.
 * 개념 수 > 문항 수면 가중치 큰 개념부터 count 개만 1문항씩 받고 나머지는 0(호출 쪽이 제외). 동률은 입력 순서.
 * 난이도 칸은 전체 분포를 개념 순서대로 나눠 담아, 개념별 칸 합 = 목표 수, 전체 칸 합 = 분포와 같다.
 */
export function allocateConcepts(concepts: ConceptTarget[], count: number, mix: DifficultyMix = DEFAULT_DIFFICULTY_MIX): ConceptAllocation[] {
  const n = concepts.length;
  let targets: number[];
  if (n > count) {
    const rank = concepts.map((c, i) => ({ i, w: c.weight })).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, Math.max(0, count));
    targets = new Array<number>(n).fill(0);
    for (const r of rank) targets[r.i] = 1;
  } else {
    targets = apportion(concepts.map((c) => c.weight), count);
  }
  const pool = distributeDifficulty(count, mix);
  // 난이도를 어려운 칸부터 개념에 번갈아 주지 않고, 순서대로 소진: 개념 i 가 target 개를 pool 에서 쉬운 쪽부터 가져간다
  const order = DIFFICULTY_ORDER.filter((d) => pool[d] > 0);
  return concepts.map((c, i) => {
    const cell: Record<BriefDifficulty, number> = { easy: 0, medium: 0, hard: 0, very_hard: 0 };
    let need = targets[i];
    for (const d of order) {
      if (need === 0) break;
      const take = Math.min(need, pool[d]);
      cell[d] = take; pool[d] -= take; need -= take;
    }
    return { conceptId: c.conceptId, target: targets[i], difficulty: cell };
  });
}
