/**
 * 저장함 내보내기 v2: 문항 원문 + 내 풀이 기록을 JSON 과 Markdown 으로 만든다.
 * JSON 은 문항 반입 형식(subject, unit_path, prompt, choices…)을 그대로 따르고 my_record 만 덧붙여서,
 * 다른 AI 가 같은 형식으로 보충 문항을 돌려주면 그대로 다시 반입할 수 있다.
 * Markdown 은 문항 마크다운 문서(QuestionDoc, D-023) — 그대로 다시 반입되고, 풀이 기록은 끝의 `## 풀이 기록` 절(반입 때 무시)에 둔다.
 * 문서 출력기는 catalog 것이라 domain 은 import 하지 않고 인자(QuestionDocWriter)로 받는다.
 * v1 → v2: version 2, unit_path 는 배열(최상위 → 말단), source_url 은 있을 때만 실린다.
 * 복수 정답(PRD-multi-answer §5.4): 정답이 2개 이상이면 correct_choices 를 덧붙이고 correct_choice 는 null (MA9). 단일·정답 없음은 모양 그대로 (MA21). 버전은 v2 유지.
 * 순수 함수라 use case 와 테스트에서 함께 쓴다.
 */
import { DIFFICULTIES, difficultyLabel, trapLabel, unitLabel, type Difficulty } from "@/shared/labels";
import type { Attempt } from "./types";

export const SAVED_EXPORT_FORMAT = "mcquiz-saved-export";
export const SAVED_EXPORT_VERSION = 2;

export type ExportUnit = { id: string; no: number | null; title: string; parent_id: string | null };

/** 선지. is_correct 는 정답 표시 — 선지 객체에 붙어 함께 움직인다 (MA19). catalog 에서 읽은 선지에는 늘 있다 */
export type ExportChoice = { ord: number; text: string; explanation: string | null; is_correct?: boolean };

export type ExportQuestion = {
  id: string;
  unit_id: string | null;
  ord: number;
  prompt: string;
  /** 전환 기간 호환값 (MA9). 정답의 원본은 choices[].is_correct — exportCorrectOrds 로 읽는다 */
  correct_choice: number | null;
  topic: string | null;
  difficulty: string | null;
  trap_types: string[] | null;
  tags: string[] | null;
  explanation: string | null;
  hint: string | null;
  source_quote: string | null;
  source_page: number | null;
  /** 웹 자료 출처. 있으면 JSON·Markdown 에 실린다 */
  source_url?: string | null;
  /** 본문 형식 (catalog C8, D-022). 있으면 JSON 에 실린다 (MCP get_question / list_questions) */
  format?: "markdown" | "plain";
  /** 검토 필요 (catalog M6). Markdown 문서의 `> 메타: 검토필요` 로만 실린다 (JSON 은 그대로) */
  needs_review?: boolean;
  choices: ExportChoice[];
};

/**
 * 정답 선지 ord (오름차순, 중복 없음). 빈 목록 = 정답 없음.
 * 선지에 정답 표시(is_correct)가 실려 있으면 그것으로 계산하고, 없으면(옛 모양 입력) correct_choice 하나로 본다
 */
export function exportCorrectOrds(q: Pick<ExportQuestion, "choices" | "correct_choice">): number[] {
  if (q.choices.some((c) => typeof c.is_correct === "boolean")) return [...new Set(q.choices.filter((c) => c.is_correct === true).map((c) => c.ord))].sort((a, b) => a - b);
  return q.correct_choice === null ? [] : [q.correct_choice];
}

/** 한 문항에 대한 내 기록 (attempts·marks·notes 를 모아 만든다) */
export type ExportRecord = {
  attempts: number;
  wrong: number;
  confused: number;
  last: boolean | null;
  lastAt: string | null;
  /** 틀린 풀이에서 고른 선지 번호 → 횟수 (복수 선택이면 고른 선지마다 +1 — 정답 선지도 들어갈 수 있다, §5.4) */
  wrongPicks: Record<number, number>;
  avgSec: number | null;
  saved: boolean;
  note: string | null;
};

export type ExportRow = { q: ExportQuestion; r: ExportRecord };

export type SavedExportInput = {
  subjectName: string;
  exportedAt: string;
  /** 어떤 조건으로 거른 목록인지 (예: "틀림 + 2회 이상 틀림") */
  filterLabel: string | null;
  units: ExportUnit[];
  rows: ExportRow[];
};

/**
 * KST 날짜·시각. ko-KR 의 format() 결과 모양은 런타임 ICU 판에 따라 다르므로("2026. 11. 27." / "2026/11/27")
 * 숫자 조각만 받아 모양은 여기서 정한다: 날짜 "2026.11.27.", 시각 "2026. 11. 27. 10:02".
 */
const KST_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function kstParts(iso: string): Record<"year" | "month" | "day" | "hour" | "minute", string> {
  const p = Object.fromEntries(KST_PARTS.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}
export const fmtKstDate = (iso: string) => { const p = kstParts(iso); return `${p.year}.${p.month}.${p.day}.`; };
export const fmtKstTime = (iso: string) => { const p = kstParts(iso); return `${p.year}. ${p.month}. ${p.day}. ${p.hour}:${p.minute}`; };
export const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

/** 단원 경로: 최상위 → 말단 (제목에 번호가 없으면 "N강" 식으로 붙인다) */
export function unitPathOf(units: readonly ExportUnit[], unitId: string | null): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const path: string[] = [];
  let cur = unitId ? byId.get(unitId) : undefined;
  let guard = 0;
  while (cur && guard++ < 10) {
    path.unshift(unitLabel(cur.no, cur.title));
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return path;
}

/**
 * 저장된 단원 제목 그대로의 경로 (최상위 → 말단, 번호 라벨을 붙이지 않는다).
 * 문항 마크다운 문서의 `## 단원` 줄은 이것을 쓴다 — 다시 반입할 때 기존 단원 제목과 글자까지 같아야 새 단원이 생기지 않는다.
 */
export function unitTitlePathOf(units: readonly ExportUnit[], unitId: string | null): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const path: string[] = [];
  let cur = unitId ? byId.get(unitId) : undefined;
  let guard = 0;
  while (cur && guard++ < 10) {
    path.unshift(cur.title);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return path;
}

/**
 * 풀이 목록 + 저장 표시 + 메모 → 내 기록 한 줄. 집계(QuestionStat)만 있을 때는 recordFromStat 을 쓴다.
 * 풀이 수 = 고른 선지가 있는 풀이. wrongPicks = 오답 풀이에서 그 선지를 고른 횟수(복수 선택이면 고른 선지마다 +1, PRD-multi-answer §5.4)
 */
export function buildRecord(attempts: readonly Pick<Attempt, "selectedOrds" | "isCorrect" | "confused" | "createdAt" | "elapsedSec">[], saved: boolean, note: string | null): ExportRecord {
  const g = { attempts: 0, wrong: 0, confused: 0, last: null as boolean | null, lastAt: null as string | null, wrongPicks: {} as Record<number, number>, secs: [] as number[] };
  for (const a of [...attempts].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
    if (a.selectedOrds.length > 0) {
      g.attempts++;
      g.last = a.isCorrect;
      g.lastAt = a.createdAt;
      if (a.isCorrect === false) {
        g.wrong++;
        for (const o of a.selectedOrds) g.wrongPicks[o] = (g.wrongPicks[o] ?? 0) + 1;
      }
      if (a.elapsedSec) g.secs.push(a.elapsedSec);
    }
    if (a.confused) g.confused++;
  }
  return {
    attempts: g.attempts,
    wrong: g.wrong,
    confused: g.confused,
    last: g.last,
    lastAt: g.lastAt,
    wrongPicks: g.wrongPicks,
    avgSec: g.secs.length ? Math.round(g.secs.reduce((s, v) => s + v, 0) / g.secs.length) : null,
    saved,
    note,
  };
}

/** 집계만으로 만든 기록 (오답 선지·평균 시간은 모른다) */
export function recordFromStat(
  s: { attemptCount: number; wrongCount: number; confusedAfter: boolean; lastCorrect: boolean | null; lastGradedAt: string | null; saved: boolean } | undefined,
  note: string | null = null,
): ExportRecord {
  return {
    attempts: s?.attemptCount ?? 0,
    wrong: s?.wrongCount ?? 0,
    confused: s?.confusedAfter ? 1 : 0,
    last: s?.lastCorrect ?? null,
    lastAt: s?.lastGradedAt ?? null,
    wrongPicks: {},
    avgSec: null,
    saved: s?.saved ?? false,
    note,
  };
}

/** 많이 틀린 순 → 헷갈림 순 → 단원 → 번호 */
export function sortExportRows(rows: readonly ExportRow[]): ExportRow[] {
  return [...rows].sort((x, y) => y.r.wrong - x.r.wrong || y.r.confused - x.r.confused || (x.q.unit_id ?? "").localeCompare(y.q.unit_id ?? "") || x.q.ord - y.q.ord);
}

/** 문항 하나를 JSON 항목으로 (반입 형식 + my_record) */
export function exportQuestionJson(subjectName: string, units: readonly ExportUnit[], { q, r }: ExportRow): Record<string, unknown> {
  const correct = exportCorrectOrds(q);
  return {
    subject: subjectName,
    unit_path: unitPathOf(units, q.unit_id),
    no: q.ord,
    prompt: q.prompt,
    topic: q.topic,
    difficulty: q.difficulty,
    trap_types: q.trap_types ?? [],
    tags: q.tags ?? [],
    correct_choice: correct.length === 1 ? correct[0] : null,
    ...(correct.length >= 2 ? { correct_choices: correct } : {}),
    explanation: q.explanation,
    hint: q.hint,
    source_quote: q.source_quote,
    source_page: q.source_page,
    ...(q.source_url ? { source_url: q.source_url } : {}),
    ...(q.format ? { format: q.format } : {}),
    choices: q.choices.map((c) => ({ ord: c.ord, text: c.text, explanation: c.explanation })),
    my_record: {
      attempts: r.attempts,
      wrong_count: r.wrong,
      confused_count: r.confused,
      last_result: r.last === null ? null : r.last ? "correct" : "wrong",
      last_solved_at: r.lastAt,
      wrong_picks: Object.entries(r.wrongPicks)
        .map(([ord, count]) => ({ ord: Number(ord), text: q.choices.find((c) => c.ord === Number(ord))?.text ?? "", count }))
        .sort((a, b) => b.count - a.count),
      avg_seconds: r.avgSec,
      saved_by_me: r.saved,
      note: r.note,
    },
  };
}

/** 문항 하나의 Markdown 줄들 ("### 단원 · N번" 부터 빈 줄까지) */
export function questionMarkdownLines(units: readonly ExportUnit[], { q, r }: ExportRow): string[] {
  const L: string[] = [];
  const flags: string[] = [];
  if (r.wrong) flags.push(`${r.wrong}회 틀림 / ${r.attempts}회 풀이`);
  else if (r.attempts) flags.push(`${r.attempts}회 풀이, 틀린 적 없음`);
  else flags.push(`아직 안 풂`);
  if (r.confused) flags.push(`헷갈림 ${r.confused}회`);
  if (r.saved) flags.push(`직접 저장`);
  if (r.last !== null) flags.push(`최근 ${r.last ? "정답" : "오답"}${r.lastAt ? ` (${fmtKstTime(r.lastAt)})` : ""}`);
  if (r.avgSec) flags.push(`평균 ${r.avgSec}초`);
  const path = unitPathOf(units, q.unit_id);
  L.push(`### ${path.length ? path.join(" › ") : "단원 미지정"} · ${q.ord}번`);
  L.push(``);
  L.push(`- 상태: ${flags.join(" · ")}`);
  const meta = [
    q.topic && `주제: ${q.topic}`,
    q.difficulty && `난이도: ${difficultyLabel(q.difficulty) ?? q.difficulty}`,
    q.trap_types?.length && `함정: ${q.trap_types.map((t) => trapLabel(t)).join(", ")}`,
  ].filter(Boolean);
  if (meta.length) L.push(`- ${meta.join(" · ")}`);
  L.push(`- 문제: ${oneLine(q.prompt)}`);
  const correct = new Set(exportCorrectOrds(q));
  for (const c of [...q.choices].sort((a, b) => a.ord - b.ord)) {
    const picks = r.wrongPicks[c.ord];
    // 정답 선지는 틀린 풀이(복수 정답에서 일부만 맞게 고름)에서 골랐어도 "정답" 으로만 적는다 (오답으로 적지 않는다)
    const mark = correct.has(c.ord) ? "정답" : picks ? `오답으로 ${picks}회 고름` : "";
    L.push(`  - ${c.ord}) ${oneLine(c.text)}${mark ? `  ← ${mark}` : ""}`);
  }
  const expl = q.explanation ?? (correctExplanations(q, correct) || null);
  if (expl) L.push(`- 해설: ${oneLine(expl).slice(0, 400)}`);
  if (q.source_quote) L.push(`- 근거: ${oneLine(q.source_quote).slice(0, 200)}`);
  if (q.source_url) L.push(`- 출처: ${q.source_url}`);
  if (r.note) L.push(`- 내 메모: ${oneLine(r.note).slice(0, 300)}`);
  L.push(``);
  return L;
}

/** 정답 선지들의 해설을 ord 순으로 " / " 로 이은 글 (없으면 빈 글자) */
function correctExplanations(q: ExportQuestion, correct: ReadonlySet<number>): string {
  return [...q.choices]
    .sort((a, b) => a.ord - b.ord)
    .filter((c) => correct.has(c.ord) && c.explanation)
    .map((c) => c.explanation as string)
    .join(" / ");
}

/** 단원별 표 (문항·오답·헷갈림). 단원이 둘 이상일 때만 */
export function unitTableLines(units: readonly ExportUnit[], sorted: readonly ExportRow[], heading: "##" | "###" = "##"): string[] {
  const byUnit = new Map<string, { n: number; wrong: number; confused: number }>();
  for (const { q, r } of sorted) {
    const k = q.unit_id ?? "__none__";
    const s = byUnit.get(k) ?? { n: 0, wrong: 0, confused: 0 };
    s.n++;
    s.wrong += r.wrong;
    s.confused += r.confused;
    byUnit.set(k, s);
  }
  if (byUnit.size <= 1) return [];
  const L = [`${heading} 단원별`, ``, `| 단원 | 문항 | 오답 | 헷갈림 |`, `|---|---:|---:|---:|`];
  for (const [k, s] of [...byUnit.entries()].sort((a, b) => b[1].wrong - a[1].wrong || b[1].n - a[1].n)) {
    const name = k === "__none__" ? "단원 미지정" : unitPathOf(units, k).join(" › ");
    L.push(`| ${name} | ${s.n} | ${s.wrong} | ${s.confused} |`);
  }
  L.push(``);
  return L;
}

/** 문항 마크다운 문서 한 문항 (catalog QuestionDocItem 과 같은 모양) */
export type DocQuestion = {
  no: number | null;
  unitPath: string[] | null;
  prompt: string;
  choices: { text: string; explanation: string | null }[];
  /** 정답 선지 위치 (1부터). 정답이 하나면 숫자, 둘 이상이면 위치 목록(오름차순), 없으면 null — catalog QuestionDocItem 과 같은 표기 */
  correct: number | number[] | null;
  explanation: string | null;
  difficulty: Difficulty | null;
  tags: string[];
  needsReview?: boolean;
  format?: "markdown" | "plain";
  topic?: string | null;
  hint?: string | null;
  trapTypes?: string[];
};

/** 문항 마크다운 문서 출력기 (catalog toQuestionDoc + 풀이 기록 절 이름). application 이 주입한다 */
export type QuestionDocWriter = {
  toQuestionDoc(subjectName: string | null, questions: readonly DocQuestion[]): string;
  recordHeading: string;
};

const isDifficulty = (d: string | null): d is Difficulty => d !== null && (DIFFICULTIES as readonly string[]).includes(d);

/** 내보내기 문항 → 문서 문항. 선지는 ord 순, 정답은 그 순서의 위치(복수 정답이면 위치마다 `[x]`, MA20), 단원은 저장된 제목 경로 (번호 라벨 없음 — 재반입 왕복) */
export function docQuestionOf(units: readonly ExportUnit[], q: ExportQuestion): DocQuestion {
  const choices = [...q.choices].sort((a, b) => a.ord - b.ord);
  const correctSet = new Set(exportCorrectOrds(q));
  const at = choices.flatMap((c, i) => (correctSet.has(c.ord) ? [i + 1] : []));
  const path = unitTitlePathOf(units, q.unit_id);
  return {
    no: q.ord,
    unitPath: path.length ? path : null,
    prompt: q.prompt,
    choices: choices.map((c) => ({ text: c.text, explanation: c.explanation })),
    correct: at.length === 0 ? null : at.length === 1 ? at[0] : at,
    explanation: q.explanation,
    difficulty: isDifficulty(q.difficulty) ? q.difficulty : null,
    tags: q.tags ?? [],
    needsReview: q.needs_review ?? false,
    format: q.format ?? "markdown",
    topic: q.topic,
    hint: q.hint,
    trapTypes: q.trap_types ?? [],
  };
}

/** 문서의 문항 순서: 단원 경로(번호 라벨 기준 — 1강·2강 순) → 번호 (같은 단원은 `##` 한 번) */
function docOrder(units: readonly ExportUnit[], rows: readonly ExportRow[]): ExportRow[] {
  const key = (r: ExportRow) => unitPathOf(units, r.q.unit_id).join("\u0000");
  return [...rows].sort((x, y) => key(x).localeCompare(key(y), "ko", { numeric: true }) || x.q.ord - y.q.ord);
}

/** 풀이 기록 절의 문항 한 줄: 어느 문항인지 + 상태 + 분석용 정보(주제·함정·근거·메모) */
export function recordLine(units: readonly ExportUnit[], { q, r }: ExportRow): string {
  const path = unitPathOf(units, q.unit_id);
  const correct = new Set(exportCorrectOrds(q));
  const parts: string[] = [];
  if (r.wrong) parts.push(`${r.wrong}회 틀림 / ${r.attempts}회 풀이`);
  else if (r.attempts) parts.push(`${r.attempts}회 풀이, 틀린 적 없음`);
  else parts.push(`아직 안 풂`);
  if (r.confused) parts.push(`헷갈림 ${r.confused}회`);
  if (r.saved) parts.push(`직접 저장`);
  if (r.last !== null) parts.push(`최근 ${r.last ? "정답" : "오답"}${r.lastAt ? ` (${fmtKstTime(r.lastAt)})` : ""}`);
  if (r.avgSec) parts.push(`평균 ${r.avgSec}초`);
  // 정답 선지는 틀린 풀이에서 골랐어도 "오답으로 고른 선지" 에 넣지 않는다 (복수 정답에서 일부만 맞게 고른 경우)
  const picks = Object.entries(r.wrongPicks)
    .map(([ord, n]) => ({ ord: Number(ord), n }))
    .filter(({ ord }) => !correct.has(ord))
    .sort((a, b) => b.n - a.n)
    .map(({ ord, n }) => `"${oneLine(q.choices.find((c) => c.ord === ord)?.text ?? "").slice(0, 60)}" ${n}회`);
  if (picks.length) parts.push(`오답으로 고른 선지: ${picks.join(", ")}`);
  if (q.topic) parts.push(`주제: ${q.topic}`);
  if (q.difficulty) parts.push(`난이도: ${difficultyLabel(q.difficulty) ?? q.difficulty}`);
  if (q.trap_types?.length) parts.push(`함정: ${q.trap_types.map((t) => trapLabel(t)).join(", ")}`);
  if (q.source_quote) parts.push(`근거: ${oneLine(q.source_quote).slice(0, 200)}`);
  if (q.source_url) parts.push(`출처: ${q.source_url}`);
  if (r.note) parts.push(`내 메모: ${oneLine(r.note).slice(0, 300)}`);
  return `- ${path.length ? path.join(" › ") : "단원 미지정"} · ${q.ord}번 (${oneLine(q.prompt).slice(0, 40)}): ${parts.join(" · ")}`;
}

export function buildSavedExport(input: SavedExportInput, writer: QuestionDocWriter): { json: unknown; markdown: string } {
  const { subjectName, exportedAt, filterLabel, units } = input;
  const sorted = sortExportRows(input.rows);

  const json = {
    format: SAVED_EXPORT_FORMAT,
    version: SAVED_EXPORT_VERSION,
    exported_at: exportedAt,
    subject: subjectName,
    filter: filterLabel,
    count: sorted.length,
    questions: sorted.map((row) => exportQuestionJson(subjectName, units, row)),
  };

  const L: string[] = [];
  const stamp = `기준 ${fmtKstDate(exportedAt)} (KST)`;
  L.push(`# ${oneLine(subjectName)}`);
  L.push(``);
  L.push(`mcquiz 저장함 내보내기 · ${stamp} · 문항 ${sorted.length}개${filterLabel ? ` · 조건: ${filterLabel}` : ""}. 문항은 문항 마크다운 문서 형식이라 고쳐서 그대로 다시 반입할 수 있고, 내 풀이 기록은 맨 끝 "${writer.recordHeading}" 절에 있습니다 (반입 때 무시).`);
  L.push(``);
  const doc = writer.toQuestionDoc(null, docOrder(units, sorted).map((row) => docQuestionOf(units, row.q))).trimEnd();
  if (doc) L.push(doc, ``);

  const wrongTotal = sorted.reduce((s, x) => s + x.r.wrong, 0);
  const repeat = sorted.filter((x) => x.r.wrong >= 2).length;
  const confusedN = sorted.filter((x) => x.r.confused > 0).length;
  const savedN = sorted.filter((x) => x.r.saved).length;
  L.push(`## ${writer.recordHeading}`);
  L.push(``);
  L.push(`${stamp}. 한 학습자가 퀴즈 앱에서 틀리거나 헷갈리거나 직접 저장한 문항 ${sorted.length}개의 풀이 기록입니다.${filterLabel ? ` 조건: ${filterLabel}.` : ""}`);
  L.push(``);
  L.push(`### 이 자료로 해 주었으면 하는 것`);
  L.push(``);
  L.push(`1. 위 문항들의 공통점을 찾아 주세요: 자주 틀리는 단원·세부 주제, 함정 유형, 오답으로 고른 선지에서 보이는 개념 혼동.`);
  L.push(`2. 그 분석을 바탕으로 보충 학습 순서와 다음 출제에서 비중을 높일 주제를 제안해 주세요.`);
  L.push(`3. 새 문항을 만든다면 같은 문항을 다시 내지 말고, 같은 개념을 다른 각도(정의·비교·적용·계산)로 물어 주세요. 형식은 위 문항들과 같은 문항 마크다운 문서(\`## 단원\`, \`### 번호.\`, 질문, \`- [ ]\`/\`- [x]\` 선지, 해설)로, 해설에 선지 번호를 쓰지 마세요 (\`n)\` 선지 해설 줄은 괜찮습니다).`);
  L.push(``);
  L.push(`### 요약`);
  L.push(``);
  L.push(`- 문항 ${sorted.length}개, 오답 합계 ${wrongTotal}회. 2회 이상 틀림 ${repeat}개, 헷갈림 표시 ${confusedN}개, 직접 저장 ${savedN}개.`);
  L.push(``);
  L.push(...unitTableLines(units, sorted, "###"));
  L.push(`### 문항별 기록 (많이 틀린 순)`);
  L.push(``);
  for (const row of sorted) L.push(recordLine(units, row));
  L.push(``);
  return { json, markdown: L.join("\n") };
}

/** 파일 이름: mcquiz_<과목>_saved_<날짜>.<ext> */
export function exportFileBase(subjectName: string, exportedAt: string): string {
  const safe = subjectName.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "");
  return `mcquiz_${safe}_saved_${exportedAt.slice(0, 10)}`;
}
