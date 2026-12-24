import { parseJsonQuestions, parseQuestionDoc, toQuestionDoc, validateQuestion, type ParsedQuestion, type QuestionDocItem } from "@/contexts/catalog";
import { err, ok, type Result } from "@/shared/result";
import {
  checkDocSize, isUuid, parseLessonJson, parseLessonMd, resolveUnitPath, toLessonJson, toLessonMd, unitPathText, type LessonDoc,
} from "../domain/content-doc";
import type { ContentStatus, Track } from "../domain/lesson";
import { orderUnits, assembleSummaryView, type SummaryUnitRef } from "../domain/summary";
import { parseSummaryDoc, parseSummaryJson, summaryBodyOf, toSummaryJson, toSummaryMd, type SummaryDoc } from "../domain/summary-doc";
import type { CheckQuestionInput, ContentDeps, ContentResult, LessonImportOutcome } from "./ports";

export type ContentKind = "lesson" | "summary";
export type ImportMode = "check" | "commit";
export type ContentFormat = "md" | "json";

/** 개념 확인 문항은 레슨당 3~5개를 권한다(경고). 한 레슨 30개까지(DB 도 같은 상한) */
export const CHECK_RECOMMENDED = { min: 3, max: 5 } as const;
export const CHECK_MAX = 30;

export const LOGIN = "로그인이 필요합니다.";
export const forbidden = (error: string): ContentResult<never> => ({ ok: false, error, code: "forbidden" });
export const FORBIDDEN = "이 과목에 레슨·요약을 넣을 권한이 없습니다. 관리자이거나 자기 개인 과목이어야 합니다.";

export type ImportContentInput = {
  kind: ContentKind;
  mode: ImportMode;
  /** MD 또는 JSON 문서 본문 (text 와 content 중 하나) */
  text?: string;
  /** 이미 파싱된 JSON 문서 */
  content?: unknown;
  /** 문서에 subject_id 가 없을 때 쓸 과목 (문서에도 있으면 같아야 한다) */
  subjectId?: string | null;
};

export type LessonImportReport = {
  kind: "lesson";
  mode: ImportMode;
  subjectId: string;
  unitId: string;
  unitPath: string[];
  track: string | null;
  title: string;
  status: ContentStatus;
  pages: number;
  action: "create" | "update";
  lessonId: string | null;
  version: number;
  checks: LessonImportOutcome["checks"];
  progressTrimmed: number;
  warnings: string[];
};
export type SummaryImportReport = {
  kind: "summary";
  mode: ImportMode;
  subjectId: string;
  track: string | null;
  status: ContentStatus;
  action: "create" | "update";
  units: { unitId: string; unitPath: string[]; keywords: number }[];
  keywords: number;
  warnings: string[];
};
export type ContentImportReport = LessonImportReport | SummaryImportReport;

export async function attempt<T>(run: () => Promise<ContentResult<T>>): Promise<ContentResult<T>> {
  try {
    return await run();
  } catch {
    return err("저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/** 입력(text 또는 content)을 JSON 값 또는 MD 문자열로 */
export function readInput(input: ImportContentInput): Result<{ json: unknown } | { md: string }> {
  if (input.content !== undefined && input.content !== null) {
    if (typeof input.content === "string") return readInput({ ...input, content: undefined, text: input.content });
    let text: string;
    try {
      text = JSON.stringify(input.content);
    } catch {
      return err("문서를 JSON 으로 읽을 수 없습니다 (너무 깊게 겹쳐 있거나 순환합니다).");
    }
    const size = checkDocSize(text);
    return size.ok ? ok({ json: input.content }) : size;
  }
  if (typeof input.text !== "string" || !input.text.trim()) return err("문서가 비어 있습니다 (text 또는 content).");
  const size = checkDocSize(input.text);
  if (!size.ok) return size;
  if (input.text.trimStart().startsWith("{")) {
    try {
      return ok({ json: JSON.parse(input.text) });
    } catch (e) {
      return err(`JSON 을 읽지 못했습니다: ${(e as Error).message}`);
    }
  }
  return ok({ md: input.text });
}

export function pickSubject(docSubject: string | null, given: string | null | undefined): Result<string> {
  const arg = given ? given.trim().toLowerCase() : null;
  if (arg !== null && !isUuid(arg)) return err("subject_id 는 과목 id(uuid)여야 합니다.");
  if (docSubject && arg && docSubject !== arg) return err("문서의 subject_id 와 요청의 subject_id 가 다릅니다.");
  const id = docSubject ?? arg;
  return id ? ok(id) : err("과목을 알 수 없습니다. 문서에 subject_id 를 적거나 subject_id 를 함께 보내세요.");
}

export function resolveTrack(tracks: Track[], name: string | null): Result<string | null> {
  if (name === null) return ok(null);
  const exact = tracks.find((t) => t.name === name);
  if (exact) return ok(exact.id);
  const squash = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
  const want = squash(name);
  const hits = tracks.filter((t) => squash(t.name) === want);
  if (hits.length > 1) return err(`트랙 "${name}" 이(가) 여러 트랙과 맞습니다. 이름을 정확히 적으세요.`);
  const hit = hits[0];
  return hit ? ok(hit.id) : err(`트랙 "${name}" 이(가) 이 과목에 없습니다. 반입은 트랙을 새로 만들지 않습니다.`);
}

// ---- 개념 확인 문항 ----

function toCheckInput(q: ParsedQuestion): Result<CheckQuestionInput> {
  const v = validateQuestion({ prompt: q.prompt, choices: q.choices, correct: q.correct, answerCount: q.answerCount, errors: q.errors, explanation: q.explanation, hint: q.hint });
  if (!v.ok) return err(v.reasons.join(", "));
  if (!q.correct.length) return err("정답이 없습니다 (개념 확인 문항은 정답이 있어야 수료를 판정합니다)");
  return ok({
    prompt: v.value.prompt,
    choices: v.value.choices.map((c, i) => ({ ord: i + 1, text: c.text, explanation: c.explanation })),
    ...(q.correct.length === 1 ? { correct_choice: q.correct[0] } : { correct_choices: q.correct }),
    explanation: v.value.explanation ?? null,
    hint: v.value.hint ?? null,
    topic: q.topic,
    difficulty: q.difficulty,
    tags: q.tags,
    format: q.format ?? "markdown",
  });
}

function readChecks(doc: LessonDoc): Result<{ questions: CheckQuestionInput[]; warnings: string[] }> {
  let parsed: { questions: ParsedQuestion[]; warnings: string[]; error?: string } | null = null;
  if (doc.checkText !== null) {
    const r = parseQuestionDoc(doc.checkText, { maxQuestions: CHECK_MAX });
    if (r.error) return err(`개념 확인: ${r.error}`);
    if (!r.questions.length) return err("개념 확인 절에서 문항을 찾지 못했습니다 (문항 마크다운 형식: ### 1. 질문 / - [x] 선지).");
    parsed = r;
  } else if (doc.checkJson !== null && doc.checkJson.length) {
    if (doc.checkJson.length > CHECK_MAX) return err(`개념 확인 문항은 ${CHECK_MAX}개까지입니다.`);
    const r = parseJsonQuestions(JSON.stringify({ questions: doc.checkJson }));
    if (r.format === "none") return err(`개념 확인: ${r.warnings[0] ?? "JSON 을 읽지 못했습니다."}`);
    parsed = r;
  }
  if (!parsed) return ok({ questions: [], warnings: ["개념 확인 문항이 없습니다. 마지막 쪽까지 읽으면 수료됩니다."] });
  const questions: CheckQuestionInput[] = [];
  const warnings = parsed.warnings.map((w) => `개념 확인: ${w}`);
  const problems: string[] = [];
  parsed.questions.forEach((q, i) => {
    const r = toCheckInput(q);
    if (r.ok) questions.push(r.data);
    else problems.push(`개념 확인 ${i + 1}번: ${r.error}`);
    warnings.push(...q.warnings.filter((w) => !/정답이 없습니다/.test(w) && !/선지가/.test(w)).map((w) => `개념 확인 ${i + 1}번: ${w}`));
  });
  if (problems.length) return err(problems.join("\n"));
  if (questions.length < CHECK_RECOMMENDED.min || questions.length > CHECK_RECOMMENDED.max) {
    warnings.push(`개념 확인 문항이 ${questions.length}개입니다 (권장 ${CHECK_RECOMMENDED.min}~${CHECK_RECOMMENDED.max}개).`);
  }
  return ok({ questions, warnings });
}

// ---- 반입 ----

async function importLesson(deps: ContentDeps, doc: LessonDoc, input: ImportContentInput): Promise<ContentResult<LessonImportReport>> {
  const subject = pickSubject(doc.subjectId, input.subjectId);
  if (!subject.ok) return subject;
  if (!(await deps.content.canEdit(subject.data))) return forbidden(FORBIDDEN);
  const [units, tracks] = await Promise.all([deps.units.list(subject.data), deps.tracks.list(subject.data)]);
  const unit = resolveUnitPath(units, doc.unitPath);
  if (!unit.ok) return unit;
  const track = resolveTrack(tracks, doc.track);
  if (!track.ok) return track;
  const checks = readChecks(doc);
  if (!checks.ok) return checks;
  const out = await deps.content.importLesson({
    subjectId: subject.data, unitId: unit.data.id, trackId: track.data, title: doc.title, bodyMd: doc.bodyMd, status: doc.status,
    pageCount: doc.pageCount, questions: checks.data.questions, dryRun: input.mode === "check",
  });
  if (!out.ok) return out;
  return ok({
    kind: "lesson", mode: input.mode, subjectId: subject.data, unitId: unit.data.id, unitPath: unit.data.path, track: doc.track, title: doc.title,
    status: doc.status, pages: doc.pageCount, action: out.data.action, lessonId: out.data.lessonId, version: out.data.version, checks: out.data.checks,
    progressTrimmed: out.data.progressTrimmed, warnings: checks.data.warnings,
  });
}

async function importSummary(deps: ContentDeps, doc: SummaryDoc, input: ImportContentInput): Promise<ContentResult<SummaryImportReport>> {
  const subject = pickSubject(doc.subjectId, input.subjectId);
  if (!subject.ok) return subject;
  if (!(await deps.content.canEdit(subject.data))) return forbidden(FORBIDDEN);
  const [units, tracks, rows] = await Promise.all([deps.units.list(subject.data), deps.tracks.list(subject.data), deps.summaries.list(subject.data)]);
  const track = resolveTrack(tracks, doc.track);
  if (!track.ok) return track;
  const resolved: { unitId: string; path: string[] }[] = [];
  const problems: string[] = [];
  for (const u of doc.units) {
    const r = resolveUnitPath(units, u.unitPath);
    if (r.ok) resolved.push({ unitId: r.data.id, path: r.data.path });
    else problems.push(r.error);
  }
  if (problems.length) return err(problems.join("\n"));
  const dup = resolved.find((r, i) => resolved.findIndex((x) => x.unitId === r.unitId) !== i);
  if (dup) return err(`같은 단원이 서로 다른 경로로 두 번 나옵니다: ${unitPathText(dup.path)}`);
  // 단원별 행(unit_id 있음)이 이미 있으면 과목 전체 요약을 넣을 때 같은 단원이 화면에 두 번 나온다 → 거부하고 kind=keywords 를 안내한다
  if (rows.some((r) => r.unitId !== null && r.trackId === track.data)) {
    return err("이 과목(트랙)에는 단원별로 따로 저장된 키워드 요약이 있어, 과목 전체 요약(kind=summary)을 넣으면 같은 단원이 화면에 두 번 나옵니다. 단원별로 고치려면 kind=keywords 를 쓰세요. 아무것도 저장하지 않았습니다.");
  }
  const existing = rows.find((r) => r.unitId === null && r.trackId === track.data);
  const report: SummaryImportReport = {
    kind: "summary", mode: input.mode, subjectId: subject.data, track: doc.track, status: doc.status, action: existing ? "update" : "create",
    units: resolved.map((r, i) => ({ unitId: r.unitId, unitPath: r.path, keywords: doc.units[i].keywords.length })),
    keywords: doc.units.reduce((n, u) => n + u.keywords.length, 0), warnings: doc.warnings,
  };
  if (input.mode === "check") return ok(report);
  const saved = await deps.content.upsertSummary({ subjectId: subject.data, trackId: track.data, status: doc.status, body: summaryBodyOf(doc, resolved.map((r) => r.path)) });
  return saved.ok ? ok({ ...report, action: saved.data.action }) : saved;
}

/**
 * 레슨·요약 문서 반입 (check: 검사만, commit: 저장). 문서는 MD 또는 JSON.
 * 로그인 필요, 쓰기 권한(관리자의 관리 과목·개인 과목 주인)이 없으면 문서를 읽기 전에 거부한다. 단원 경로가 없으면 새 단원을 만들지 않고 실패한다.
 */
export async function importContent(deps: ContentDeps, input: ImportContentInput): Promise<ContentResult<ContentImportReport>> {
  if (!deps.user) return err(LOGIN);
  if (input.kind !== "lesson" && input.kind !== "summary") return err("kind 는 lesson 또는 summary 여야 합니다.");
  if (input.mode !== "check" && input.mode !== "commit") return err("mode 는 check 또는 commit 이어야 합니다.");
  // 권한 사전 확인: 과목을 이미 알면(인자) 문서를 읽기 전에 거부한다
  if (input.subjectId) {
    if (!isUuid(input.subjectId.trim())) return err("subject_id 는 과목 id(uuid)여야 합니다.");
    const allowed = await attempt(async () => ok(await deps.content.canEdit(input.subjectId!.trim().toLowerCase())));
    if (allowed.ok && !allowed.data) return forbidden(FORBIDDEN);
  }
  const raw = readInput(input);
  if (!raw.ok) return raw;
  return attempt<ContentImportReport>(async () => {
    if (input.kind === "lesson") {
      const doc = "json" in raw.data ? parseLessonJson(raw.data.json) : parseLessonMd(raw.data.md);
      return doc.ok ? importLesson(deps, doc.data, input) : doc;
    }
    const doc = "json" in raw.data ? parseSummaryJson(raw.data.json) : parseSummaryDoc(raw.data.md);
    return doc.ok ? importSummary(deps, doc.data, input) : doc;
  });
}

// ---- 내보내기 ----

export type ExportedItem = {
  /** 레슨이면 레슨 id */
  id: string | null;
  unitPath: string[];
  track: string | null;
  title: string | null;
  status: ContentStatus;
  /** md 면 문자열, json 이면 문서 객체 */
  content: string | Record<string, unknown>;
};
export type ContentExport = { kind: ContentKind; subjectId: string; format: ContentFormat; items: ExportedItem[] };

const asNumber = (v: unknown): number | null => (typeof v === "number" ? v : null);
const asString = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

type CheckChoice = { ord?: unknown; is_correct?: unknown };
const checkChoices = (q: Record<string, unknown>): CheckChoice[] => (Array.isArray(q.choices) ? (q.choices as CheckChoice[]) : []);

/** 저장된 확인 문항의 정답 목록: 선지의 is_correct (있으면), 없으면 옛 correct_choice */
function checkCorrect(q: Record<string, unknown>): number[] {
  const cs = checkChoices(q);
  if (cs.some((c) => typeof c.is_correct === "boolean")) return cs.flatMap((c, i) => (c.is_correct === true ? [typeof c.ord === "number" ? c.ord : i + 1] : []));
  const n = asNumber(q.correct_choice);
  return n === null ? [] : [n];
}

/** JSON 내보내기의 확인 문항: 선지는 옛 모양(is_correct 없이), 복수 정답만 correct_choice 대신 correct_choices (MA21) */
function checkJson(q: Record<string, unknown>): Record<string, unknown> {
  const correct = checkCorrect(q);
  const out: Record<string, unknown> = { ...q, choices: checkChoices(q).map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== "is_correct"))) };
  if (correct.length > 1) {
    delete out.correct_choice;
    out.correct_choices = correct;
  }
  return out;
}

function checkDocItems(questions: Record<string, unknown>[]): QuestionDocItem[] {
  return questions.map((q, i) => {
    const choices = Array.isArray(q.choices) ? (q.choices as { text?: unknown; explanation?: unknown }[]) : [];
    const d = asString(q.difficulty);
    return {
      no: i + 1,
      unitPath: null,
      prompt: String(q.prompt ?? ""),
      choices: choices.map((c) => ({ text: String(c.text ?? ""), explanation: asString(c.explanation) })),
      correct: checkCorrect(q),
      explanation: asString(q.explanation),
      difficulty: d === "easy" || d === "medium" || d === "hard" || d === "very_hard" ? d : null,
      tags: Array.isArray(q.tags) ? q.tags.filter((t): t is string => typeof t === "string") : [],
      format: q.format === "plain" ? "plain" : "markdown",
      topic: asString(q.topic),
      hint: asString(q.hint),
    };
  });
}

/** 레슨·요약 내보내기 (편집 권한자만). 본문만 — 그림·풀이 기록은 없다. 반입 문서 형식과 같아 그대로 다시 반입할 수 있다 */
export async function exportContent(deps: ContentDeps, input: { kind: ContentKind; subjectId: string; format: ContentFormat }): Promise<ContentResult<ContentExport>> {
  if (!deps.user) return err(LOGIN);
  if (input.kind !== "lesson" && input.kind !== "summary") return err("kind 는 lesson 또는 summary 여야 합니다.");
  if (input.format !== "md" && input.format !== "json") return err("format 은 md 또는 json 이어야 합니다.");
  const subjectId = input.subjectId.trim().toLowerCase();
  if (!isUuid(subjectId)) return err("subject_id 는 과목 id(uuid)여야 합니다.");
  return attempt(async () => {
    if (!(await deps.content.canEdit(subjectId))) return forbidden("이 과목의 레슨·요약을 내보낼 권한이 없습니다. 관리자이거나 자기 개인 과목이어야 합니다.");
    const [units, tracks] = await Promise.all([deps.units.list(subjectId), deps.tracks.list(subjectId)]);
    const trackName = (id: string | null) => (id === null ? null : (tracks.find((t) => t.id === id)?.name ?? null));
    const order = new Map(orderUnits(units).map((u, i) => [u.id, { i, path: u.path }]));
    const items: ExportedItem[] = [];
    if (input.kind === "lesson") {
      const [lessons, checks] = await Promise.all([deps.content.listLessons(subjectId), deps.content.listChecks(subjectId)]);
      const sorted = [...lessons].sort((a, b) => (order.get(a.unitId)?.i ?? 1e9) - (order.get(b.unitId)?.i ?? 1e9) || (trackName(a.trackId) ?? "").localeCompare(trackName(b.trackId) ?? "", "ko"));
      for (const l of sorted) {
        const own = checks.filter((c) => c.lessonId === l.id).sort((a, b) => a.ord - b.ord).map((c) => c.question);
        const doc = { subjectId, unitPath: order.get(l.unitId)?.path ?? [], track: trackName(l.trackId), title: l.title, status: l.status, bodyMd: l.bodyMd };
        const content = input.format === "md" ? toLessonMd(doc, own.length ? toQuestionDoc(null, checkDocItems(own)) : null) : toLessonJson(doc, own.map(checkJson));
        items.push({ id: l.id, unitPath: doc.unitPath, track: doc.track, title: l.title, status: l.status, content });
      }
    } else {
      const rows = await deps.summaries.list(subjectId);
      for (const trackId of [...new Set(rows.map((r) => r.trackId))]) {
        const mine = rows.filter((r) => r.trackId === trackId);
        const view = assembleSummaryView(mine, units as SummaryUnitRef[], tracks);
        const doc = {
          subjectId, track: trackName(trackId), status: (mine.some((r) => r.status === "draft") ? "draft" : "published") as ContentStatus,
          conclusion: view.conclusion, wrapUp: view.wrapUp, sections: view.sections,
        };
        items.push({ id: null, unitPath: [], track: doc.track, title: null, status: doc.status, content: input.format === "md" ? toSummaryMd(doc) : toSummaryJson(doc) });
      }
    }
    return ok({ kind: input.kind, subjectId, format: input.format, items });
  });
}
