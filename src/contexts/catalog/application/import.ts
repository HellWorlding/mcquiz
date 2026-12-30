import { err, ok, type Result } from "@/shared/result";
import type { Unit } from "../domain/types";
import { correctOrds, isMultiAnswer, multiAnswerSummary } from "../domain/answer";
import { AUTHORING_GUIDE } from "../domain/import/authoring-guide";
import { confidenceFromScores, questionTokens, restrictCandidates, type UnitAssignment } from "../domain/import/classify";
import { findDuplicatePrompts, planImport } from "../domain/import/dedupe";
import { applyAnswerKey, parseRules } from "../domain/import/parse";
import { parseJsonQuestions } from "../domain/import/parse-json";
import { mergeAnswerKey, unitNoFromFilename } from "../domain/import/parse-text";
import { normalizeTarget, normalizeUnitTitle, targetFromFilename, unitNoFromTitle, walkUnitPath, normalizeSubjectName } from "../domain/import/targets";
import { parseQuestionDoc } from "../domain/import/question-doc";
import { LOW_CONFIDENCE, OPTIONAL_FIELDS, type OptionalField, type ParsedQuestion, type ParseResult, type PreviewQuestion } from "../domain/import/types";
import { needsReviewOf, parseQuestionFormat, validateQuestions, type FailedQuestion } from "../domain/question";
import { lintQuestionMarkdown } from "../domain/markdown-lint";
import { descendantIds, findUnitByNo, leafUnits, unitPathOf } from "../domain/unit";
import { attempt, requireAdmin } from "./guards";
import type { CatalogDeps, QuestionInsert } from "./ports";

export type ImportPreview = {
  questions: PreviewQuestion[];
  warnings: string[];
  format: string;
  suggestedTitle: string;
  sourceFilename: string | null;
  /** 파일이 과목을 지정한 경우: 과목 이름 → 문항 수 */
  subjectOverrides: Record<string, number>;
};

export type SaveSummary = { setId: string; count: number; inserted: number; updated: number; failed: FailedQuestion[] };

export type PreviewImportInput = {
  subjectId: string;
  files?: { name: string; bytes: Uint8Array }[];
  text?: string | null;
  /** 이미 파싱된 JSON (MCP 등). 문자열이면 그대로 파싱 */
  json?: unknown;
  answerText?: string | null;
  /** auto: 자동 분류 · manual: targetUnitId 에 모두 넣기 */
  assignMode?: "auto" | "manual";
  /** 자동 분류 때 상위 단원으로 후보를 제한, manual 때 배정 단원 */
  targetUnitId?: string | null;
};

const MAX_FILES = 60;

/** 마크다운 경고 머리 (C9). 저장은 막지 않는다 */
const MD_PREFIX = "마크다운 ";

/** S-10. MCP check problems 에 싣는 마크다운 경고 상한: 문항당 · 전체. 넘친 것은 "… 외 N건" 한 줄로 */
export const MD_PROBLEMS_PER_QUESTION = 2;
export const MD_PROBLEMS_TOTAL = 20;

/**
 * C9. 문항별 마크다운 경고를 q.warnings 에 덧붙이고 경고가 생긴 문항 번호(1부터)를 돌려준다.
 * format 이 plain 인 문항은 글자 그대로 보이므로 보지 않는다.
 */
function addMarkdownWarnings(questions: ParsedQuestion[]): number[] {
  const hit: number[] = [];
  questions.forEach((q, i) => {
    if (q.format === "plain") return;
    const ws = lintQuestionMarkdown(q);
    if (ws.length === 0) return;
    q.warnings.push(...ws.map((w) => MD_PREFIX + w));
    hit.push(i + 1);
  });
  return hit;
}

/** 규칙 파서 → (비면) AI 파서 → 정답지 병합 */
export async function parseWithFallback(deps: CatalogDeps, text: string, answerText: string | null, opts: { allowAI?: boolean } = {}): Promise<ParseResult> {
  let result = parseRules(text);
  // 문서 오류(문항 상한 초과 등)는 AI 로 다시 읽지 않는다
  if (result.error) return result;
  if (result.questions.length === 0 && opts.allowAI !== false && deps.ai) {
    try {
      const ai = await deps.ai.parseQuestions(text);
      if (ai && ai.questions.length) result = ai;
    } catch (e) {
      result.warnings.push(`AI 파싱 실패: ${(e as Error).message}`);
    }
  }
  return applyAnswerKey(result, answerText);
}

/**
 * 문항 하나를 단원에 배정한다.
 * 1) 원문 단원 표시 → 2) Postgres 키워드 매칭(classify_unit) → 3) OpenAI (어댑터가 있고 신뢰도가 낮을 때)
 */
export async function classifyQuestion(
  deps: CatalogDeps,
  subjectId: string,
  units: Unit[],
  q: ParsedQuestion,
  opts: { preferParent?: string | null; useAI?: boolean } = {},
): Promise<UnitAssignment> {
  if (units.length === 0) return { unitId: null, confidence: null, candidates: [], method: "none" };
  // 상위 단원이 지정됐으면 번호 힌트·키워드·AI 모두 그 하위 단원 안에서만 고른다
  const allowed = opts.preferParent ? new Set(descendantIds(units, opts.preferParent)) : null;
  const pickable = allowed ? units.filter((u) => allowed.has(u.id)) : units;
  if (q.unitHint !== null) {
    const u = findUnitByNo(pickable, q.unitHint, opts.preferParent ?? null);
    if (u) return { unitId: u.id, confidence: 1, candidates: [{ unitId: u.id, score: 1 }], method: "hint" };
  }
  const tokens = questionTokens(q);
  let candidates = tokens.length > 0 ? await deps.units.classify(subjectId, tokens).catch(() => []) : [];
  candidates = restrictCandidates(candidates, allowed);
  const confidence = confidenceFromScores(candidates.map((c) => c.score));
  if (candidates.length > 0 && confidence >= LOW_CONFIDENCE) return { unitId: candidates[0].unitId, confidence, candidates, method: "keyword" };

  if ((opts.useAI ?? true) && deps.ai && pickable.length > 0) {
    try {
      const pool = candidates.slice(0, 3).map((c) => c.unitId);
      const ai = await deps.ai.classifyUnit({ subjectId, units: pickable, question: q, candidateUnitIds: pool });
      if (ai) return { unitId: ai.unitId, confidence: ai.confidence, candidates, method: "ai" };
    } catch (e) {
      // AI 는 보조 수단이다. 키 오류·네트워크 오류가 나도 키워드 결과로 계속 간다.
      console.warn("[classify] OpenAI 호출 실패, 키워드 결과 사용:", (e as Error).message);
    }
  }
  return { unitId: candidates[0]?.unitId ?? null, confidence: candidates.length ? confidence : null, candidates, method: candidates.length ? "keyword" : "none" };
}

/**
 * 단원 경로(["Collocation", "Part 3"])를 따라 내려가며 없는 단원은 만든다. 마지막 단원 id 를 돌려준다.
 * units 는 호출자가 미리 읽어 둔 목록이며, 새로 만든 단원은 여기에도 추가된다.
 */
export async function ensureUnitPath(deps: CatalogDeps, subjectId: string, path: string[], units: Unit[]): Promise<string | null> {
  const walked = walkUnitPath(units, subjectId, path);
  let parentId = walked.parentId;
  for (const title of walked.missing) {
    const no = unitNoFromTitle(title);
    const siblings = units.filter((u) => u.subjectId === subjectId && u.parentId === parentId);
    const sort = no ?? siblings.reduce((m, u) => Math.max(m, u.sort), 0) + 1;
    let created: Unit;
    try {
      created = await deps.units.insert({ subjectId, parentId, title, no, sort });
    } catch (e) {
      // 같은 번호가 이미 있으면(unique, C3) 번호 없이 다시 시도
      if (no === null) throw new Error(`단원 "${title}" 생성 실패: ${(e as Error).message}`);
      try {
        created = await deps.units.insert({ subjectId, parentId, title, no: null, sort });
      } catch (e2) {
        throw new Error(`단원 "${title}" 생성 실패: ${(e2 as Error).message}`);
      }
    }
    units.push(created);
    parentId = created.id;
  }
  return parentId;
}

/** 과목 이름으로 과목을 찾고, 없으면(관리자) 공개 과목으로 만든다 */
async function resolveSubjectByName(deps: CatalogDeps, rawName: string, createIfMissing: boolean): Promise<{ id: string; name: string } | null> {
  const name = normalizeSubjectName(rawName);
  const found = await deps.subjects.byName(name);
  if (found) return found;
  if (!createIfMissing) return null;
  return deps.subjects.create(name, "public");
}

/** 반입 1단계: 파일/텍스트/JSON → 파싱 → 단원 배정 → 미리보기 (관리자) */
export async function previewImport(deps: CatalogDeps, input: PreviewImportInput): Promise<Result<ImportPreview>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const subjectId = input.subjectId;
  const files = input.files ?? [];
  const pasted = input.text ?? "";
  const jsonText = input.json === undefined || input.json === null ? "" : typeof input.json === "string" ? input.json : JSON.stringify(input.json);
  if (!subjectId) return err("과목을 선택하세요.");
  if (!pasted.trim() && !jsonText.trim() && files.length === 0) return err("문제 텍스트를 붙여 넣거나 파일을 올리세요.");
  if (files.length > MAX_FILES) return err(`파일은 한 번에 ${MAX_FILES}개까지 올릴 수 있습니다.`);

  return attempt(async () => {
    const units = await deps.units.list(subjectId);
    const warnings: string[] = [];
    const parsed: ParsedQuestion[] = [];
    let format = "none";
    let sourceFilename: string | null = null;

    // 정답지로 보이는 파일은 따로 모아 문제 파일에 병합한다
    const answerFiles = files.filter((f) => /정답|해설|answer|key/i.test(f.name));
    const questionFiles = files.filter((f) => !answerFiles.includes(f));
    let answerCombined = input.answerText ?? "";
    for (const f of answerFiles) answerCombined += "\n" + (await deps.extractText(f.name, f.bytes));

    let fileTitle: string | null = null;
    for (const f of questionFiles) {
      const text = await deps.extractText(f.name, f.bytes);
      const r = await parseWithFallback(deps, text, null);
      if (r.error) throw new Error(`${f.name}: ${r.error}`);
      const fileUnit = unitNoFromFilename(f.name);
      const fromName = targetFromFilename(f.name);
      if (r.title && !fileTitle) fileTitle = r.title;
      for (const q of r.questions) {
        if (fromName && !q.subjectName) {
          q.subjectName = fromName.subject;
          if (!q.unitPath) q.unitPath = fromName.unitPath;
        }
        if (q.unitHint === null && fileUnit !== null && !q.subjectName) q.unitHint = fileUnit;
      }
      parsed.push(...r.questions);
      warnings.push(...r.warnings.map((w) => `${f.name}: ${w}`));
      if (r.questions.length) format = r.format;
      if (r.questions.length === 0) warnings.push(`${f.name}: 문항을 찾지 못했습니다.`);
      sourceFilename = sourceFilename ? `${sourceFilename}, ${f.name}` : f.name;
    }
    if (pasted.trim()) {
      const r = await parseWithFallback(deps, pasted, null);
      if (r.error) throw new Error(r.error);
      parsed.push(...r.questions);
      warnings.push(...r.warnings);
      if (r.questions.length) format = r.format;
    }
    if (jsonText.trim()) {
      const r = parseJsonQuestions(jsonText);
      if (r.title && !fileTitle) fileTitle = r.title;
      parsed.push(...r.questions);
      warnings.push(...r.warnings);
      if (r.questions.length) format = r.format;
    }
    if (answerCombined.trim() && parsed.length) {
      const m = mergeAnswerKey(parsed, answerCombined);
      warnings.push(...m.warnings);
      if (m.merged === 0) warnings.push("정답지에서 정답을 찾지 못했습니다. 번호 형식을 확인하세요.");
    }
    if (parsed.length === 0) throw new Error("문항을 하나도 찾지 못했습니다. 형식을 확인하세요.");
    const mdHit = addMarkdownWarnings(parsed);
    if (mdHit.length)
      warnings.push(`마크다운 경고: 문항 ${mdHit.length}개 (#${mdHit.slice(0, 10).join(", #")}${mdHit.length > 10 ? " …" : ""}) — 저장은 되지만 화면에서 다르게 보일 수 있습니다. 문항별 경고를 보세요.`);

    const questions: PreviewQuestion[] = [];
    const subjectOverrides: Record<string, number> = {};
    const subjectIdByName = new Map<string, string>();
    const unitsBySubject = new Map<string, Unit[]>([[subjectId, units]]);
    const unitsOf = async (sid: string) => {
      if (!unitsBySubject.has(sid)) unitsBySubject.set(sid, await deps.units.list(sid));
      return unitsBySubject.get(sid)!;
    };
    const assignMode = input.assignMode ?? "auto";
    const targetUnitId = input.targetUnitId ?? null;
    for (let i = 0; i < parsed.length; i++) {
      const q = parsed[i];
      let unitId: string | null = null;
      let unitConfidence: number | null = null;
      let unitCandidates: UnitAssignment["candidates"] = [];
      // 파일이 과목/단원 경로를 지정한 문항: 그 과목으로 보내고 단원은 경로대로 (없으면 생성)
      if (q.subjectName || q.unitPath) {
        if (q.subjectName) {
          const t = normalizeTarget(q.subjectName, q.unitPath);
          q.subjectName = t.subject;
          q.unitPath = t.unitPath;
        }
        let sid = subjectId;
        if (q.subjectName) {
          if (!subjectIdByName.has(q.subjectName)) {
            const s = await resolveSubjectByName(deps, q.subjectName, true);
            if (!s) {
              warnings.push(`#${i + 1}: 과목 "${q.subjectName}" 를 찾지 못했습니다.`);
              continue;
            }
            subjectIdByName.set(q.subjectName, s.id);
          }
          sid = subjectIdByName.get(q.subjectName)!;
          subjectOverrides[q.subjectName] = (subjectOverrides[q.subjectName] ?? 0) + 1;
        }
        const uList = await unitsOf(sid);
        if (q.unitPath?.length) {
          unitId = await ensureUnitPath(deps, sid, q.unitPath, uList);
          unitConfidence = 1;
        } else {
          const a = await classifyQuestion(deps, sid, uList, q, { preferParent: null });
          unitId = a.unitId;
          unitConfidence = a.confidence;
          unitCandidates = a.candidates;
        }
        questions.push({ ...q, key: `q${i}`, subjectId: sid, unitId, unitConfidence, unitCandidates });
        continue;
      }
      if (assignMode === "manual" && targetUnitId) {
        unitId = targetUnitId;
        unitConfidence = 1;
      } else {
        const a = await classifyQuestion(deps, subjectId, units, q, { preferParent: targetUnitId });
        unitId = a.unitId;
        unitConfidence = a.confidence;
        unitCandidates = a.candidates;
      }
      questions.push({ ...q, key: `q${i}`, subjectId, unitId, unitConfidence, unitCandidates });
    }

    const suggestedTitle = fileTitle ?? sourceFilename?.split(",")[0]?.replace(/\.[a-z0-9]+$/i, "") ?? `붙여넣기 ${new Date().toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}`;
    return { questions, warnings, format, suggestedTitle, sourceFilename, subjectOverrides };
  });
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/**
 * C10. 덮어쓰기 때 그대로 둘 열: 파일이 적지 않았고(given 에 없음) 값도 빈 선택 열.
 * given 이 없으면(시험지 텍스트·AI·옛 화면) 예전처럼 모두 바꾼다. 미리보기에서 값을 채웠으면 바꾼다.
 */
export function keepFields(q: Pick<ParsedQuestion, OptionalField | "given">): OptionalField[] {
  if (!q.given) return [];
  return OPTIONAL_FIELDS.filter((f) => !q.given!.includes(f) && isEmpty(q[f]));
}

const toInsert = (sid: string, q: PreviewQuestion): QuestionInsert => ({
  subjectId: sid,
  unitId: q.unitId,
  unitConfidence: q.unitConfidence,
  prompt: q.prompt,
  choices: q.choices.map((c, j) => ({ ord: j + 1, text: c.text, explanation: c.explanation })),
  correct: q.correct,
  explanation: q.explanation,
  hint: q.hint,
  tags: q.tags,
  points: q.points,
  topic: q.topic,
  difficulty: q.difficulty,
  trapTypes: q.trapTypes,
  sourceQuote: q.sourceQuote,
  sourcePage: q.sourcePage,
  needsReview: needsReviewOf(q),
  ...(q.format ? { format: q.format } : {}),
  keep: keepFields(q),
});

export type SaveResult = { setId: string; count: number; inserted: number; updated: number };

/**
 * C7. 한 과목의 문항을 저장한다. 같은 (과목, 단원, 질문) 문항이 이미 있으면 새로 만들지 않고 덮어쓴다(선지 포함).
 * 새 문항은 이번 세트에 들어가고, 덮어쓴 문항은 원래 세트에 그대로 남는다.
 */
export async function saveQuestionSet(
  deps: CatalogDeps,
  input: { subjectId: string; title: string; sourceFilename: string | null; createdBy: string | null; questions: PreviewQuestion[] },
): Promise<SaveResult> {
  // 기존 문항 찾기 1: 같은 파일(source_filename)에서 온 같은 단원·같은 번호
  let byFilePos: { id: string; unitId: string | null; ord: number }[] = [];
  if (input.sourceFilename) {
    const setIds = await deps.sets.idsBySourceFilename(input.subjectId, input.sourceFilename);
    if (setIds.length) byFilePos = await deps.questions.findBySets(setIds);
  }
  // 기존 문항 찾기 2: (unit_id, prompt)
  const prompts = [...new Set(input.questions.map((q) => q.prompt))];
  const byPrompt: { id: string; unitId: string | null; prompt: string }[] = [];
  for (let i = 0; i < prompts.length; i += 100) byPrompt.push(...(await deps.questions.findByPrompts(input.subjectId, prompts.slice(i, i + 100))));

  const plan = planImport(input.questions, { byFilePos, byPrompt });
  // created_by 는 profiles FK. UUID 가 아닌 가짜 사용자(CLI 의 "service") 면 null
  const createdBy = input.createdBy && /^[0-9a-f-]{36}$/i.test(input.createdBy) ? input.createdBy : null;
  // 세트 생성·새 문항·덮어쓰기를 한 번에(원자적으로) 적용한다. 새 문항이 없으면 세트는 만들지 않고, 첫 덮어쓴 문항의 세트로 안내한다
  const r = await deps.questions.applyImport({
    subjectId: input.subjectId,
    set: { id: null, title: input.title, sourceFilename: input.sourceFilename, createdBy },
    inserts: plan.toInsert.map((q, i) => ({ ...toInsert(input.subjectId, q), ord: q.no ?? i + 1 })),
    updates: plan.toUpdate.map(({ id, q }) => ({ id, q: toInsert(input.subjectId, q) })),
  });
  return { setId: r.setId ?? "", count: r.inserted + r.updated, inserted: r.inserted, updated: r.updated };
}

/**
 * S-9. 화면(클라이언트)이 돌려보낸 미리보기 문항의 format 을 다시 읽는다. 없거나 빈 값이면 지정 없음(새 문항 markdown,
 * 덮어쓰기는 기존 값 유지), 대소문자·공백은 정리, 알 수 없는 값이면 err.
 */
function checkPreviewFormats(questions: PreviewQuestion[]): Result<PreviewQuestion[]> {
  const out: PreviewQuestion[] = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const raw: unknown = q.format;
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
      const rest = { ...q };
      delete rest.format;
      out.push(rest);
      continue;
    }
    const f = parseQuestionFormat(raw);
    if (!f.ok) return err(`#${i + 1}: 본문 형식(format)은 markdown 또는 plain 이어야 합니다 (받은 값: ${JSON.stringify(raw)?.slice(0, 40) ?? String(raw)}).`);
    out.push({ ...q, format: f.value });
  }
  return ok(out);
}

/** 반입 2단계: 검증 → 통과한 문항 저장(같은 단원·질문은 덮어쓰기) → 실패 목록 (관리자) */
export async function commitImport(
  deps: CatalogDeps,
  input: { subjectId: string; title: string; sourceFilename: string | null; questions: PreviewQuestion[] },
): Promise<Result<SaveSummary & { subjectIds: string[] }>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const title = input.title.trim();
  if (!title) return err("세트 이름을 입력하세요.");
  const checked = checkPreviewFormats(input.questions);
  if (!checked.ok) return checked;
  const { valid, failed } = validateQuestions(checked.data);
  if (valid.length === 0) return err(`저장할 수 있는 문항이 없습니다. ${failed.map((f) => `#${f.index + 1} ${f.reason}`).join(" / ")}`);
  return attempt(async () => {
    // 파일이 과목을 지정한 문항은 그 과목으로, 나머지는 화면에서 고른 과목으로. 서로 섞이지 않는다.
    const bySubject = new Map<string, PreviewQuestion[]>();
    for (const q of valid) {
      const sid = q.subjectId ?? input.subjectId;
      bySubject.set(sid, [...(bySubject.get(sid) ?? []), q]);
    }
    let setId = "";
    let count = 0, inserted = 0, updated = 0;
    for (const [sid, qs] of bySubject) {
      const r = await saveQuestionSet(deps, { subjectId: sid, title, sourceFilename: input.sourceFilename, createdBy: g.data.id, questions: qs });
      if (!setId) setId = r.setId;
      count += r.count; inserted += r.inserted; updated += r.updated;
    }
    return { setId, count, inserted, updated, failed, subjectIds: [...bySubject.keys()] };
  });
}

export type ImportReport = {
  mode: "check" | "commit";
  received: number;
  valid: number;
  failed: number;
  duplicates_with_existing: number;
  problems: string[];
  duplicates: string[];
  /** "복수 정답 n문항(2개 x · 3개 y)" — 통과한 문항 중 복수 정답이 있을 때만 (실수로 두 개 체크한 것을 사람이 보게) */
  multi_answer?: string;
  next?: string;
  results?: { subject: string; inserted: number; updated: number }[];
};

/**
 * 외부(MCP) 반입 입력. questions(JSON 문항 배열) 와 markdown(문항 마크다운 문서, D-023) 중 하나.
 * markdown 은 문서에 과목이 없으므로(`# 과목` 은 무시) subjectId 로 과목을 정한다.
 */
export type ImportQuestionsInput = {
  questions?: unknown[];
  markdown?: string;
  subjectId?: string;
  mode: "check" | "commit";
  setTitle?: string;
};

/**
 * 외부(MCP) 반입: JSON 문항 배열 또는 문항 마크다운 문서 → 과목·단원 경로로 배정 → check 는 검사만, commit 은 저장.
 * 없는 과목은 만들지 않는다. check 모드에서는 단원도 만들지 않는다.
 */
export async function importQuestions(deps: CatalogDeps, input: ImportQuestionsInput): Promise<Result<ImportReport>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return err("문항 넣기는 관리자 계정만 할 수 있습니다.");
  const isDoc = input.markdown !== undefined;
  if (isDoc && input.questions !== undefined) return err("questions(JSON) 와 markdown(문서) 중 하나만 보내세요.");
  if (!isDoc && input.questions === undefined) return err("questions(JSON 문항 배열) 또는 markdown(문항 마크다운 문서)이 필요합니다.");
  if (isDoc && !input.subjectId) return err("markdown 으로 넣을 때는 과목(subject_id)이 필요합니다. 문서의 # 과목 줄은 쓰지 않습니다.");
  const parsed = isDoc ? parseQuestionDoc(input.markdown ?? "") : parseJsonQuestions(JSON.stringify(input.questions));
  if (parsed.error) return err(`${parsed.error} 아무것도 저장하지 않았습니다.`);
  if (parsed.questions.length === 0) return err(`문항을 읽지 못했습니다: ${parsed.warnings.join("; ") || "형식을 확인하세요"}`);
  addMarkdownWarnings(parsed.questions);
  return attempt(async () => {
    const subjects = await deps.subjects.list({ publicOnly: false });
    const subjectByName = new Map(subjects.map((s) => [s.name, s.id]));
    const fixed = isDoc ? subjects.find((s) => s.id === input.subjectId) : undefined;
    if (isDoc && !fixed) throw new Error("과목을 찾을 수 없거나 볼 권한이 없습니다. list_subjects 의 id 를 쓰세요.");
    const unitsCache = new Map<string, Unit[]>();
    const preview: PreviewQuestion[] = [];
    // 문서 수준 경고(문항을 못 찾은 부분 등)도 문제로 알린다
    const problems: string[] = isDoc ? parsed.warnings.map((w) => `문서: ${w}`) : [];
    // S11. JSON 문항은 문항마다 subject 로 과목을 정한다 — 같이 보낸 subject_id 는 쓰지 않는다고 알린다
    if (!isDoc && input.subjectId) problems.push("subject_id 는 markdown 에서만 쓰입니다 — questions(JSON) 는 문항마다 subject 로 과목을 정합니다 (subject_id 무시).");
    // 과목·단원 경로를 먼저 정한다 (과목을 못 찾거나 단원이 없어 건너뛴 문항은 failed 에 센다)
    let skipped = 0;
    const targets: { i: number; q: (typeof parsed.questions)[number]; sid: string; unitPath: string[] | null }[] = [];
    for (let i = 0; i < parsed.questions.length; i++) {
      const q = parsed.questions[i];
      // 문서 반입은 과목이 정해져 있다 — 묶음 과목 이름 합치기(normalizeTarget) 없이 단원 이름만 정리한다
      if (fixed) q.subjectName = fixed.name;
      const t = fixed ? { subject: fixed.name, unitPath: q.unitPath?.map(normalizeUnitTitle).filter(Boolean) ?? null } : normalizeTarget(q.subjectName, q.unitPath);
      const sid = fixed ? fixed.id : t.subject ? subjectByName.get(t.subject) : null;
      if (!sid) {
        problems.push(`#${i + 1}: 과목 "${t.subject ?? "(없음)"}" 을 찾을 수 없습니다. list_subjects 의 이름을 그대로 쓰세요.`);
        skipped++;
        continue;
      }
      targets.push({ i, q, sid, unitPath: t.unitPath?.length ? t.unitPath : null });
    }
    // 단원 없는 문항: 같은 과목에 질문문이 같은 기존 문항이 있으면 그 문항을 덮어쓰고 단원은 그대로 둔다 (단원 없이 내보낸 문항의 왕복)
    const keptUnits = new Map<string, Set<string | null>>();
    for (const sid of new Set(targets.filter((x) => !x.unitPath).map((x) => x.sid))) {
      const prompts = [...new Set(targets.filter((x) => !x.unitPath && x.sid === sid).map((x) => x.q.prompt))];
      for (let k = 0; k < prompts.length; k += 100)
        for (const r of await deps.questions.findByPrompts(sid, prompts.slice(k, k + 100))) {
          const key = `${sid}|${r.prompt}`;
          if (!keptUnits.has(key)) keptUnits.set(key, new Set());
          keptUnits.get(key)!.add(r.unitId);
        }
    }
    for (const { i, q, sid, unitPath } of targets) {
      const base = { ...q, key: `q${i}`, subjectId: sid, unitConfidence: 1, unitCandidates: [] };
      if (!unitPath) {
        const kept = keptUnits.get(`${sid}|${q.prompt}`);
        if (kept?.size === 1) {
          preview.push({ ...base, unitId: [...kept][0] });
          continue;
        }
        if (kept && kept.size > 1) problems.push(`#${i + 1}: 단원이 없고, 같은 질문문의 기존 문항이 여러 단원에 있어 어느 것을 덮어쓸지 정할 수 없습니다. ${isDoc ? "문항 위에 `## 단원 > 소단원` 줄을 두세요." : "unit_path 를 주세요."}`);
        else problems.push(isDoc ? `#${i + 1}: 단원이 없습니다. 문항 위에 \`## 단원 > 소단원\` 줄을 두세요.` : `#${i + 1}: unit_path 가 없습니다.`);
        skipped++;
        continue;
      }
      if (!unitsCache.has(sid)) unitsCache.set(sid, await deps.units.list(sid));
      const units = unitsCache.get(sid)!;
      let unitId: string | null = null;
      if (input.mode === "commit") unitId = await ensureUnitPath(deps, sid, unitPath, units);
      else {
        const w = walkUnitPath(units, sid, unitPath);
        unitId = w.missing.length ? null : w.parentId;
        if (!unitId) problems.push(`#${i + 1}: 단원 ${JSON.stringify(unitPath)} 은 새로 만들어집니다 (기존 단원이면 이름을 글자까지 맞추세요).`);
      }
      preview.push({ ...base, unitId });
    }
    // 정답이 없거나 파서 경고가 있는 문항은 넣지 않는다
    const noAnswer = new Set(preview.filter((q) => !q.correct.length).map((q) => q.key));
    // 마크다운 경고는 저장을 막지 않으므로 응답이 길어지지 않게 문항당·전체 상한을 둔다 (다른 문제는 모두 싣는다)
    let mdShown = 0;
    let mdHidden = 0;
    for (const q of preview) {
      const i = Number(q.key.slice(1)) + 1;
      if (noAnswer.has(q.key)) problems.push(`#${i}: 정답(correct_choice)이 없거나 선지 범위를 벗어납니다 — ${q.prompt.slice(0, 40)}`);
      let mdHere = 0;
      for (const w of q.warnings) {
        if (w.startsWith("정답이 없습니다")) continue;
        if (w.startsWith(MD_PREFIX)) {
          if (mdHere >= MD_PROBLEMS_PER_QUESTION || mdShown >= MD_PROBLEMS_TOTAL) {
            mdHidden++;
            continue;
          }
          mdHere++;
          mdShown++;
        }
        problems.push(`#${i}: ${w}`);
      }
    }
    const mdOverflow = mdHidden > 0 ? `… 외 ${mdHidden}건 (마크다운 경고, 저장은 막지 않음)` : null;
    const { valid, failed } = validateQuestions(preview.filter((q) => !noAnswer.has(q.key)));
    for (const f of failed) problems.push(`#${f.index + 1}: ${f.reason} — ${f.prompt.slice(0, 40)}`);
    // 중복: 같은 과목에 질문문이 같은 문항 (C7)
    const duplicates: string[] = [];
    for (const sid of new Set(valid.map((q) => q.subjectId!))) {
      const mine = valid.filter((q) => q.subjectId === sid);
      const existing: string[] = [];
      for (let i = 0; i < mine.length; i += 50) existing.push(...(await deps.questions.findByPrompts(sid, mine.slice(i, i + 50).map((q) => q.prompt))).map((r) => r.prompt));
      duplicates.push(...findDuplicatePrompts(mine, existing));
    }
    // 마크다운 경고(C9)는 저장을 막지 않는다 — 그것만 있으면 commit 해도 된다고 안내한다
    const markdownOnly = (problems.length > 0 || mdOverflow !== null) && problems.every((p) => p.includes(`: ${MD_PREFIX}`));
    if (mdOverflow) problems.push(mdOverflow);
    const multi = multiAnswerSummary(valid);
    const report: ImportReport = { mode: input.mode, received: isDoc ? parsed.questions.length : (input.questions?.length ?? 0), valid: valid.length, failed: failed.length + noAnswer.size + skipped, duplicates_with_existing: duplicates.length, problems, duplicates, ...(multi ? { multi_answer: multi } : {}) };
    if (input.mode === "check") {
      if (markdownOnly && duplicates.length === 0)
        return { ...report, next: "형식 문제 없음. 마크다운 경고는 저장을 막지 않습니다 — 화면에서 의도대로 보이게 고친 뒤 다시 check 하거나, 그대로 mode=commit 으로 넣어도 됩니다." };
      return { ...report, next: problems.length === 0 && duplicates.length === 0 ? "문제 없음. mode=commit 으로 다시 부르면 넣습니다." : "위 문제를 고친 뒤 다시 check 하세요. 중복 문항은 commit 시 같은 단원이면 덮어쓰고, 다른 단원이면 새로 들어갑니다." };
    }
    if (valid.length === 0) throw new Error("넣을 수 있는 문항이 없습니다.");
    const results: { subject: string; inserted: number; updated: number }[] = [];
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    for (const sid of new Set(valid.map((q) => q.subjectId!))) {
      const r = await saveQuestionSet(deps, { subjectId: sid, title: input.setTitle ?? `MCP ${stamp}`, sourceFilename: null, createdBy: g.data.id, questions: valid.filter((q) => q.subjectId === sid) });
      results.push({ subject: subjects.find((s) => s.id === sid)?.name ?? sid, inserted: r.inserted, updated: r.updated });
    }
    return { ...report, results };
  });
}

/** 출제 형식 안내. subjectId 를 주면 그 과목의 기존 단원 경로와 실제 문항 예시를 덧붙인다 */
export async function authoringGuide(deps: CatalogDeps, subjectId?: string): Promise<string> {
  if (!subjectId) return AUTHORING_GUIDE;
  const [subject, units] = await Promise.all([deps.subjects.byId(subjectId, { publicOnly: deps.user === null }), deps.units.list(subjectId)]);
  if (!subject) return AUTHORING_GUIDE;
  let extra = `\n## 이 과목의 기존 단원 경로 (subject = "${subject.name}")\n\n${leafUnits(units)
    .map((u) => `- ${JSON.stringify(unitPathOf(units, u.id))}`)
    .sort()
    .join("\n")}\n`;
  const sample = await deps.questions.sampleOf(subjectId);
  if (sample) {
    const ex = {
      subject: subject.name,
      unit_path: unitPathOf(units, sample.unitId),
      no: 1,
      prompt: sample.prompt,
      topic: sample.topic,
      difficulty: sample.difficulty,
      trap_types: sample.trapTypes,
      ...(isMultiAnswer(sample.choices) ? { correct_choices: correctOrds(sample.choices) } : { correct_choice: sample.correctChoice }),
      explanation: sample.explanation,
      hint: sample.hint,
      source_quote: sample.sourceQuote,
      source_page: sample.sourcePage,
      format: sample.format,
      choices: sample.choices.map((c) => ({ ord: c.ord, text: c.text })),
    };
    extra += `\n## 이 과목의 실제 문항 예시\n\n\`\`\`json\n${JSON.stringify(ex, null, 2)}\n\`\`\`\n`;
  }
  return AUTHORING_GUIDE + extra;
}

export { AUTHORING_GUIDE };
