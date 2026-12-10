/**
 * 업로드 생성 지침 검증 (UG15) + 난이도 분포·개념별 목표 수 배분. 순수 함수.
 * 지침은 데이터다: 검증을 통과한 값만 별도 JSON 필드로 모델에 준다(시스템 지시에 잇지 않는다).
 * 1단계(관리자 대량 출제) 도메인에 같은 규칙이 없어 여기서 새로 둔다.
 *
 * 난이도 키는 저장 난이도 1~4 (catalog DIFFICULTY_LEVELS: 1 하 · 2 중 · 3 상 · 4 최상, generated-item 의 1|2|3|4 와 같다).
 * PRD "기본 중 70 · 상 30" = { 2: 70, 3: 30 }.
 *
 * 배분 함수(apportion·distributeDifficulty·allocateConcepts)는 어떤 입력에도 합 불변식을 지킨다:
 * 가중치가 유한한 0 이상이 아니면 0, total 은 유한한 0 이상 정수로 내림, 믹스 합≠100 은 비율로 정규화, 쓸 수 있는 값이 없으면 기본 믹스.
 */
import { failure, type AuthoringFailure } from "./failure";

export type BriefChoiceCount = 4 | 5;
export type BriefKind = "concept" | "memorize";
export type DifficultyLevel = 1 | 2 | 3 | 4;
/** 난이도(1~4)별 비율(%) — 합 100, 정수 */
export type DifficultyMix = Partial<Record<DifficultyLevel, number>>;
export type DifficultyCells = Record<DifficultyLevel, number>;

export const DIFFICULTY_LEVEL_LABEL: Record<DifficultyLevel, string> = { 1: "하", 2: "중", 3: "상", 4: "최상" };
export const BRIEF_LIMITS = { defaultCount: 10, maxCount: 30, unitNameMax: 40, noteMax: 200 } as const;
export const DEFAULT_DIFFICULTY_MIX: DifficultyMix = { 2: 70, 3: 30 };
const LEVELS: DifficultyLevel[] = [1, 2, 3, 4];

export type BriefInput = {
  choiceCount?: unknown; kind?: unknown; mix?: unknown; count?: unknown; unitName?: unknown; note?: unknown;
};
export type AuthoringBrief = {
  choiceCount: BriefChoiceCount; kind: BriefKind; mix: DifficultyMix; count: number;
  unitName: string | null; note: string | null;
};
export type BriefErrorCode =
  | "choice_count" | "kind" | "mix" | "count" | "unit_name" | "unit_type" | "note_length" | "note_type" | "control_chars" | "delimiter";
export type BriefResult = { ok: true; data: AuthoringBrief } | AuthoringFailure<BriefErrorCode>;

const fail = (code: BriefErrorCode, error: string): BriefResult => failure(code, error);

/**
 * 보이지 않거나 방향·모양을 바꾸는 문자: 제어문자(탭·줄바꿈 제외, 둘은 구분자 검사) · \p{Cf}(00AD·200B~200F·202A~202E·2060~206F·FEFF·태그 E0001·E0020~E007F)
 * · 짝 없는 서로게이트 · 한글 채움 문자(115F·1160·3164·FFA0) · 태그 블록 전체(E0000~E007F)·변형 선택자(FE00~FE0F·E0100~E01EF) · 줄/문단 구분(2028·2029).
 * ZWJ(200D)는 이모지 사이에서만 허용한다.
 */
const HIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\p{Cs}\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u2028\u2029]/u;
/** ZWJ: 앞이 이모지·피부색·VS16 이고 뒤가 이모지일 때만 (😀 뒤 ZWJ 끝·연속·글자 앞은 거부). 원문에서 먼저 걷는다 */
const EMOJI_ZWJ = /(?<=[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu;
/** VS15·VS16: 이모지 뒤, 또는 숫자·#·* 뒤에서 keycap(20E3)이 따를 때만 */
const EMOJI_VS = /(?<=\p{Extended_Pictographic})[\uFE0E\uFE0F]|(?<=[0-9#*])\uFE0F(?=\u20E3)/gu;
/** 허용하는 이모지 장식을 걷어 낸 문자열 (피부색 1F3FB~1F3FF·keycap 20E3 은 원래 거부 대상 아님) */
const stripAllowedEmojiParts = (s: string) => s.replace(EMOJI_ZWJ, "").replace(EMOJI_VS, "");
export const hasHiddenChars = (s: string) => HIDDEN_CHARS.test(stripAllowedEmojiParts(s));

/** 데이터 칸을 깨려는 구분자: 코드 울타리·꺾쇠·중괄호·줄바꿈·탭 */
const DELIMITERS = /```|[<>{}\t\r\n]/;

/** 사용자가 보는 글자(자소 묶음) 수. NFC 로 맞춘 뒤 센다 — NFD 한글·결합 문자·이모지를 한 글자로 */
export function visibleLength(s: string): number {
  const t = s.normalize("NFC");
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    let n = 0;
    for (const _ of new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(t)) { void _; n++; }
    return n;
  }
  return [...t].length;
}

function text(
  v: unknown, max: number, label: string, codeLen: BriefErrorCode, codeType: BriefErrorCode,
): { value: string | null } | AuthoringFailure<BriefErrorCode> {
  if (v === undefined || v === null) return { value: null };
  if (typeof v !== "string") return failure(codeType, `${label}은 글자여야 해요`);
  if (hasHiddenChars(v)) return failure("control_chars", `${label}에 쓸 수 없는 문자가 들어 있어요`);
  const t = v.trim();
  if (t === "") return { value: null };
  if (DELIMITERS.test(t)) return failure("delimiter", `${label}에 쓸 수 없는 기호(< > { } 코드 울타리, 줄바꿈·탭)가 있어요`);
  if (visibleLength(t) > max) return failure(codeLen, `${label}은 ${max}자까지 쓸 수 있어요`);
  return { value: t };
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

  const unit = text(input.unitName, BRIEF_LIMITS.unitNameMax, "단원명", "unit_name", "unit_type");
  if ("ok" in unit) return unit;
  const note = text(input.note, BRIEF_LIMITS.noteMax, "자유 문장", "note_length", "note_type");
  if ("ok" in note) return note;
  return { ok: true, data: { choiceCount: cc, kind, mix, count, unitName: unit.value, note: note.value } };
}

/** 없으면 기본(중 70·상 30). 키는 "1"~"4" 만. 알 수 없는 키·음수·소수·합≠100 은 null. 0% 항목은 뺀다 */
export function normalizeMix(mix: unknown): DifficultyMix | null {
  if (mix === undefined || mix === null) return { ...DEFAULT_DIFFICULTY_MIX };
  if (typeof mix !== "object" || Array.isArray(mix)) return null;
  const out: DifficultyMix = {};
  let sum = 0;
  for (const [k, v] of Object.entries(mix)) {
    if (!/^[1-4]$/.test(k)) return null;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) return null;
    if (v > 0) out[Number(k) as DifficultyLevel] = v;
    sum += v;
  }
  return sum === 100 ? out : null;
}

const safeWeight = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const safeTotal = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);

/** 최대잔여법: 가중치 비례로 total 을 정수 배분. 합 = total(비유한·음수 가중치는 0, 전부 0 이면 균등). 동률은 앞쪽 우선 */
export function apportion(weights: number[], total: number): number[] {
  const n = weights.length;
  const t = safeTotal(total);
  if (n === 0 || t === 0) return new Array<number>(n).fill(0);
  let w = weights.map(safeWeight);
  let wsum = w.reduce((a, b) => a + b, 0);
  const max = Math.max(...w);
  if (!(max > 0)) { w = w.map(() => 1); wsum = n; }
  // 정수 가중치는 나눗셈 없이 정수 나머지로 비교해 부동소수점 오차가 동률 순서를 바꾸지 않게 한다
  const exactInt = Number.isFinite(wsum) && w.every(Number.isInteger) && w.every((x) => x * t <= Number.MAX_SAFE_INTEGER);
  if (!exactInt && max > 0) { w = w.map((x) => x / max); wsum = w.reduce((a, b) => a + b, 0); } // 큰 가중치에도 넘치지 않게 공통 스케일
  const out: number[] = [];
  const rem: number[] = [];
  w.forEach((x, i) => {
    if (exactInt) { rem[i] = (x * t) % wsum; out[i] = (x * t - rem[i]) / wsum; }
    else { const e = (x * t) / wsum; out[i] = Math.floor(e); rem[i] = e - out[i]; }
  });
  let left = t - out.reduce((a, b) => a + b, 0);
  const order = rem.map((r, i) => ({ i, r })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k++, left--) out[order[k % n].i] += 1;
  return out;
}

/** 문항 수를 난이도 비율대로 나눈다. 합 = count. 합≠100 이면 비율로 정규화(최대잔여법), 0 이하·비유한만 있으면 기본 믹스 */
export function distributeDifficulty(count: number, mix: DifficultyMix = DEFAULT_DIFFICULTY_MIX): DifficultyCells {
  const w = (m: DifficultyMix) => LEVELS.map((d) => safeWeight(m[d]));
  let weights = w(mix ?? {});
  if (!weights.some((x) => x > 0)) weights = w(DEFAULT_DIFFICULTY_MIX);
  const parts = apportion(weights, count);
  return { 1: parts[0], 2: parts[1], 3: parts[2], 4: parts[3] };
}

export type ConceptTarget = { conceptId: string; weight: number };
export type ConceptAllocation = { conceptId: string; target: number; difficulty: DifficultyCells };

/**
 * 개념별 목표 문항 수 배분. 합 = count(count 는 0 이상 정수로 내림).
 * 개념 수 ≤ 문항 수면 모든 개념이 최소 1문항, 남은 수를 가중치 비례로. 개념 수 > 문항 수면 가중치 큰 개념부터 count 개만 1문항씩, 나머지 0(호출 쪽이 제외).
 * 난이도 칸: 개념마다 처음 전체 비율대로 이상값(목표 × 열 합 / 문항 수)을 정하고 ±1 안으로 반올림(개념 순서가 난이도가 되지 않는다) 개념별 칸 합 = 목표 수, 전체 칸 합 = distributeDifficulty.
 */
export function allocateConcepts(concepts: ConceptTarget[], count: number, mix: DifficultyMix = DEFAULT_DIFFICULTY_MIX): ConceptAllocation[] {
  const n = concepts.length;
  const total = safeTotal(count);
  let targets: number[];
  if (n > total) {
    const rank = concepts.map((c, i) => ({ i, w: safeWeight(c.weight) })).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, total);
    targets = new Array<number>(n).fill(0);
    for (const r of rank) targets[r.i] = 1;
  } else {
    const extra = apportion(concepts.map((c) => c.weight), total - n);
    targets = extra.map((e) => e + 1);
  }
  const colTotal = LEVELS.map((d) => distributeDifficulty(total, mix)[d]);
  const cells = roundMatrix(targets, colTotal, total);
  return concepts.map((c, i) => ({
    conceptId: c.conceptId, target: targets[i],
    difficulty: { 1: cells[i][0], 2: cells[i][1], 3: cells[i][2], 4: cells[i][3] } as DifficultyCells,
  }));
}

/**
 * 행 합 rows · 열 합 cols(둘의 총합 = total)인 정수 행렬을, 각 칸이 이상값 rows[i]*cols[l]/total 의 내림~올림 안에 들도록 만든다
 * (행렬 반올림 정리: 항상 존재). 내림 값을 먼저 깔고 남은 행·열 몫을 최대 유량(증가 경로)으로 채운다 — 후속 행의 오차가 쌓이지 않는다.
 */
function roundMatrix(rows: number[], cols: number[], total: number): number[][] {
  const m = rows.map(() => cols.map(() => 0));
  if (total <= 0) return m;
  const room = rows.map(() => cols.map(() => 0)); // 올림 여지 0/1
  const needRow = rows.slice();
  const needCol = cols.slice();
  rows.forEach((r, i) => cols.forEach((c, l) => {
    const f = Math.floor((r * c) / total);
    m[i][l] = f; needRow[i] -= f; needCol[l] -= f;
    room[i][l] = (r * c) % total > 0 ? 1 : 0;
  }));
  for (let i = 0; i < rows.length; i++) {
    while (needRow[i] > 0) {
      // 행 i → 열 → (이미 올림한 다른 행을 되돌려) 남은 열 몫에 닿는 증가 경로
      const seenCol = new Set<number>();
      const seenRow = new Set<number>([i]);
      const augment = (row: number): boolean => {
        for (let l = 0; l < cols.length; l++) {
          if (room[row][l] === 0 || seenCol.has(l)) continue;
          seenCol.add(l);
          const take = () => { m[row][l] += 1; room[row][l] = 0; };
          if (needCol[l] > 0) { needCol[l] -= 1; take(); return true; }
          for (let j = 0; j < rows.length; j++) {
            if (seenRow.has(j) || room[j][l] !== 0 || m[j][l] === 0 || (rows[j] * cols[l]) % total === 0) continue;
            seenRow.add(j);
            if (augment(j)) { m[j][l] -= 1; room[j][l] = 1; take(); return true; }
          }
        }
        return false;
      };
      if (!augment(i)) break;
      needRow[i] -= 1;
    }
  }
  return m;
}
