/**
 * 변형 문항 만들기 use case (PRD 11b W1·W2, 조각 15).
 * 접수(admit, UG20) → 원 문항·근거 읽기 → 생성 → 조립 → 중복 제거(UG31) → 검증(UG30) → 통과분만 개인 세트에 저장 → 원장·finish.
 * 동기 실행이라 시간 예산(50초)이 있다. 예산을 넘기면 저장 0 으로 끝내고 원장에는 실제 쓴 만큼만 남는다.
 * 멱등(UG33): requestId 가 같으면 같은 작업을 다시 쓰고 모델·저장을 되풀이하지 않는다.
 * 풀이 기록이 있는 문항은 지우지 않는다(이 use case 는 삭제를 하지 않는다). 공개 과목에는 쓰지 않는다(개인 과목에만 추가).
 */
import { err, ok, type Result } from "@/shared/result";
import { estimateCost, type CostEstimate } from "../domain/cost";
import { failure, type AuthoringFailure } from "../domain/failure";
import { parseGenerated, type GeneratedItem } from "../domain/generated-item";
import { parseJudgeResponse } from "../domain/judge-response";
import type { AdmissionCode } from "../domain/limits";
import { validateVariantRequest, type VariantRequestErrorCode, type VariantRequestItem } from "../domain/variant-request";
import { decideVerdict } from "../domain/verdict";
import { assembleVariant, type AssembledQuestion } from "./assemble";
import { toPersonalQuestionInput } from "./personal-input";
import type { AuthoringDeps, CostRecordInput, EvidenceChunk, JobItemInput, PersonalQuestionInput, SourceQuestion } from "./ports";
import { isDuplicateVariant } from "./variant-dedupe";

export const VARIANT_BUDGET_MS = 50_000;
/** 새 호출을 시작하는 데 필요한 최소 남은 시간. 이보다 적으면 시작하지 않는다 */
export const VARIANT_MIN_CALL_MS = 8_000;
/** 호출 제한 시간 = 남은 예산 − 이 여유(저장·마감용) */
export const VARIANT_FINISH_MARGIN_MS = 2_000;
/** catalog.add_personal_questions 의 단원 깊이 상한 */
const MAX_UNIT_DEPTH = 2;
/** infrastructure/openai-prompts.ts 레지스트리에 등록된 버전이어야 한다(openai-client.test.ts 가 확인) */
export const VARIANT_PROMPT_VERSION = "v2";
const EVIDENCE_LIMIT = 5;
const ADD_BATCH = 30;
/** 판정은 해설 있는 문항에서 호출이 2회라 어림 토큰을 2배로 잡는다(없는 문항도 위로 잡아 안전하게) */
const JUDGE_CALL_FACTOR = 2;

export type CreateVariantsInput = {
  /** 클라이언트가 만든 요청 id. 같은 값으로 다시 부르면 같은 작업(멱등) */
  requestId: string;
  items: VariantRequestItem[];
};

export type VariantSlotResult = {
  slot: number;
  parentQuestionId: string;
  /** 저장된 개인 문항 id (통과분) */
  questionId?: string;
  /** 못 만든 사유 코드 */
  reasonCode?: string;
};

export type CreateVariantsOutput = {
  jobId: string;
  reused: boolean;
  status: "done" | "failed";
  added: number;
  failed: number;
  slots: VariantSlotResult[];
  /** 개인 세트 id (저장이 있었을 때) */
  setIds: string[];
  /** 결과는 저장됐지만 부수 기록이 실패한 경우의 안내 */
  warnings?: string[];
  spentUsd: number;
  hasPassage: boolean;
};

export type VariantFailureCode = AdmissionCode | VariantRequestErrorCode | "guest" | "base_is_personal" | "unit_path_too_deep" | "bad_request" | "read_failed" | "in_progress" | "time_budget" | "cost_budget" | "ledger_error" | "save_failed" | "internal";

export type CreateVariantsResult = Result<CreateVariantsOutput> | AuthoringFailure<VariantFailureCode>;

const fail = (code: VariantFailureCode, error: string) => failure(code, error);

const hasUsage = (u?: { inputTokens: number; outputTokens: number }): u is { inputTokens: number; outputTokens: number } => !!u && (u.inputTokens > 0 || u.outputTokens > 0);

type Slot = { slot: number; parent: SourceQuestion };
type Passed = { slot: number; parent: SourceQuestion; q: AssembledQuestion };

export function estimateVariantCost(deps: Pick<AuthoringDeps, "prices">, total: number): Result<CostEstimate> {
  const base = estimateCost(deps.prices.generate, deps.prices.judge, total);
  if (!base.ok) return err(base.error);
  // 판정 부분만 JUDGE_CALL_FACTOR 배
  const judgeUsd = Math.round(base.data.judgeUsd * JUDGE_CALL_FACTOR * 1e6) / 1e6;
  const totalUsd = Math.round((base.data.generateUsd + judgeUsd) * 1e6) / 1e6;
  return ok({ generateUsd: base.data.generateUsd, judgeUsd, totalUsd, maxUsd: Math.round(Math.ceil(totalUsd * 1.5 * 1e6)) / 1e6 });
}

function fromView(
  view: { id: string; status: string; spentUsd: number; items: JobItemInput[] },
  reused: boolean,
  hasPassage: boolean,
): CreateVariantsOutput {
  const slots: VariantSlotResult[] = [...view.items]
    .sort((a, b) => a.slot - b.slot)
    .map((i) => ({ slot: i.slot, parentQuestionId: i.parentQuestionId ?? "", ...(i.questionId ? { questionId: i.questionId } : {}), ...(i.verdict === "fail" ? { reasonCode: i.reasonCode ?? "failed" } : {}) }));
  const added = slots.filter((s) => s.questionId).length;
  return { jobId: view.id, reused, status: view.status === "done" ? "done" : "failed", added, failed: slots.length - added, slots, setIds: [], spentUsd: view.spentUsd, hasPassage };
}

export async function createVariants(deps: AuthoringDeps, input: CreateVariantsInput): Promise<CreateVariantsResult> {
  const user = deps.user;
  if (!user) return fail("guest", "로그인이 필요해요");
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!requestId || requestId.length > 100) return fail("bad_request", "요청 번호가 올바르지 않아요");

  const startedAt = deps.clock.now().getTime();
  const elapsed = () => deps.clock.now().getTime() - startedAt;

  // 1. 원 문항 읽기 + 요청 검증 (모델 호출·접수 전)
  const ids = input.items.map((i) => i.questionId);
  const read = await deps.questions.getQuestions(ids);
  if (!read.ok) return fail("read_failed", read.error);
  const byId = new Map(read.data.map((q) => [q.id, q]));
  const validated = validateVariantRequest(
    { items: input.items },
    input.items.map((i) => ({ id: i.questionId, readable: byId.has(i.questionId), passage: byId.get(i.questionId)?.passage ?? false })),
  );
  if (!validated.ok) return validated;
  const { items: reqItems, total, hasPassage } = validated.data;

  // 저장 단계에서 어차피 실패할 원 문항은 접수·예약 없이 미리 거부한다 (M4)
  for (const it of reqItems) {
    const q = byId.get(it.questionId)!;
    if (q.isPersonal) return fail("base_is_personal", "내 개인 문항으로는 변형을 만들 수 없어요. 원래 과목의 문항을 골라 주세요");
    if ((q.unitPath?.length ?? 0) > MAX_UNIT_DEPTH) return fail("unit_path_too_deep", "단원 단계가 너무 깊은 문항은 변형을 만들 수 없어요");
  }

  // 2. 접수 (UG20: 거부되면 모델은 부르지 않는다)
  const est = estimateVariantCost(deps, total);
  if (!est.ok) return fail("bad_request", est.error);
  const admitted = await deps.jobs.admit({
    owner: user.id,
    kind: "variant",
    idempotencyKey: `variant:${requestId}`,
    params: { items: reqItems.map((i) => ({ questionId: i.questionId, count: i.count })) },
    genModel: deps.models.generate,
    judgeModel: deps.models.judge,
    promptVersion: VARIANT_PROMPT_VERSION,
    estimatedUsd: est.data.totalUsd,
    maxUsd: est.data.maxUsd,
    subjectId: byId.get(reqItems[0].questionId)?.subjectId,
  });
  if (!admitted.ok) return admitted;
  const { jobId, reused, status } = admitted.data;

  // 같은 요청의 재호출(UG33): 끝난 작업은 저장된 결과를 돌려주고, 진행 중이면 기다리라고 한다
  if (reused) {
    if (status === "queued" || status === "running") return fail("in_progress", "같은 요청을 처리하고 있어요. 잠시 뒤 확인해 주세요");
    const view = await deps.jobs.getMine(user.id, jobId);
    if (!view.ok) return fail("read_failed", view.error);
    if (!view.data) return fail("internal", "작업을 찾을 수 없어요");
    return ok(fromView(view.data, true, hasPassage));
  }

  // 접수 이후에는 어떤 경로로 끝나도 finish 가 불린다 (B1). 서버리스가 중간에 죽어 남는 running 은 조각 32(임대)가 정리한다.
  const slots: Slot[] = [];
  for (const it of reqItems) for (let k = 0; k < it.count; k++) slots.push({ slot: slots.length, parent: byId.get(it.questionId)! });
  const results = new Map<number, JobItemInput>();
  const setFail = (slot: Slot, reasonCode: string) => results.set(slot.slot, { slot: slot.slot, parentQuestionId: slot.parent.id, verdict: "fail", reasonCode, attempt: 1 });
  const safeFinish = async (status: "done" | "failed", errorCode?: string): Promise<Result<{ warning?: string }>> => {
    try {
      const a = await deps.jobs.addItems(jobId, [...results.values()].sort((x, y) => x.slot - y.slot));
      let f = await deps.jobs.finish(user.id, jobId, status, errorCode);
      if (!f.ok) f = await deps.jobs.finish(user.id, jobId, status, errorCode); // 한 번 더
      if (!f.ok) return err(`작업을 마감하지 못했어요: ${f.error}`);
      // 문항은 이미 저장됐으므로 기록 실패는 실패로 보고하지 않고 경고만 한다
      return ok(a.ok ? {} : { warning: "작업 기록을 남기지 못했어요. 만든 문항은 저장됐어요" });
    } catch (e) {
      try { await deps.jobs.finish(user.id, jobId, "failed", "internal"); } catch { /* 마지막 시도 */ }
      return err(`작업을 마감하지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const started = await deps.jobs.start(user.id, jobId);
  if (!started.ok) {
    await safeFinish("failed", "internal");
    return fail("internal", started.error);
  }

  let spent = 0;
  let abort: { code: VariantFailureCode; message: string } | null = null;
  const stop = (code: VariantFailureCode, message: string) => { abort ??= { code, message }; };

  const record = async (usage: { inputTokens: number; outputTokens: number }, step: CostRecordInput["step"], seq: number) => {
    const price = step === "generate" ? deps.prices.generate : deps.prices.judge;
    const model = step === "generate" ? deps.models.generate : deps.models.judge;
    const r = await deps.jobs.recordCost(user.id, jobId, { step, attempt: 1, seq, model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, unitInputUsdPer1M: price.inputPer1M, unitOutputUsdPer1M: price.outputPer1M });
    if (!r.ok) stop("ledger_error", r.error);
    else spent += r.data;
  };
  /** 새 모델 호출을 시작해도 되는가: 남은 시간이 호출 1회 최대 시간 이상이고 비용이 상한 이하일 때만 (M1) */
  const canStartCall = (): boolean => {
    if (abort) return false;
    if (VARIANT_BUDGET_MS - elapsed() < VARIANT_MIN_CALL_MS) stop("time_budget", "시간이 오래 걸려 중단했어요. 다시 시도해 주세요");
    else if (spent > est.data.maxUsd) stop("cost_budget", "예상 비용을 넘어 중단했어요");
    return abort === null;
  };
  /** 이번 호출에 줄 제한 시간(ms): 남은 예산 − 마감 여유 */
  const callTimeout = () => Math.max(1_000, VARIANT_BUDGET_MS - elapsed() - VARIANT_FINISH_MARGIN_MS);
  /** 끝난 뒤 점검: 예산을 넘겼으면 저장하지 않는다 */
  const exceeded = (): boolean => {
    if (elapsed() >= VARIANT_BUDGET_MS) stop("time_budget", "시간이 오래 걸려 중단했어요. 다시 시도해 주세요");
    else if (spent > est.data.maxUsd) stop("cost_budget", "예상 비용을 넘어 중단했어요");
    return abort !== null;
  };
  const abortRun = async (): Promise<CreateVariantsResult> => {
    const a = abort as { code: VariantFailureCode; message: string } | null;
    for (const s of slots) if (!results.has(s.slot)) setFail(s, a?.code ?? "not_processed");
    await safeFinish("failed", a?.code ?? "internal");
    return fail(a?.code ?? "internal", a?.message ?? "중단했어요");
  };

  try {
    // 3. 개인 과목 (중복 판정에 필요) — 원 문항 과목마다 하나
    const personalBySubject = new Map<string, string>();
    const existingBySubject = new Map<string, { prompt: string }[]>();
    for (const q of reqItems.map((r) => byId.get(r.questionId)!)) {
      if (personalBySubject.has(q.subjectId)) continue;
      const p = await deps.personal.ensurePersonalSubject(q.subjectId);
      if (!p.ok) { stop("save_failed", p.error); return await abortRun(); }
      personalBySubject.set(q.subjectId, p.data);
      const prompts = await deps.questions.promptsInSubject(p.data);
      // 중복 검사 자료를 못 읽으면 검사를 건너뛰지 않고 중단한다(UG31)
      if (!prompts.ok) { stop("read_failed", "기존 문항을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요"); return await abortRun(); }
      existingBySubject.set(q.subjectId, prompts.data.map((prompt) => ({ prompt })));
    }

    // 4a. 원 문항마다 생성 (병렬)
    const parents = reqItems.map((r) => byId.get(r.questionId)!);
    type Generated = { evidence: EvidenceChunk[]; items: GeneratedItem[] | null; error?: string };
    const generatedBy = await Promise.all(parents.map(async (parent, pi): Promise<Generated | null> => {
      const mine = slots.filter((s) => s.parent.id === parent.id);
      if (!canStartCall()) return null;
      const ev = await deps.evidence.evidenceFor(parent, EVIDENCE_LIMIT);
      const evidence: EvidenceChunk[] = ev.ok ? ev.data : [];
      const passage = parent.passage && parent.passageText ? parent.passageText : undefined;
      if (!canStartCall()) return null; // 근거를 기다리는 동안 예산이 바뀌었을 수 있다
      const generated = await deps.generation.generateVariants({
        parent: { prompt: parent.prompt, choices: parent.choices, correctIndex: parent.correctIndex, explanation: parent.explanation, difficulty: parent.difficulty, unitPath: parent.unitPath, subjectName: parent.subjectName, ...(passage ? { passageText: passage } : {}) },
        count: mine.length,
        evidence,
        promptVersion: VARIANT_PROMPT_VERSION,
        model: deps.models.generate,
        timeoutMs: callTimeout(),
      });
      // 실패한 호출도 응답을 받아 쓴 토큰이 있으면 원장에 남긴다
      if (!generated.ok) {
        if (hasUsage(generated.usage)) await record(generated.usage, "generate", pi);
        return { evidence, items: null, error: "generation_error" };
      }
      await record(generated.data.usage, "generate", pi);
      const parsed = parseGenerated(generated.data.raw, { maxItems: mine.length });
      return parsed.ok ? { evidence, items: parsed.data } : { evidence, items: null, error: "generation_invalid" };
    }));

    // 4b. 조립 → 중복 제거 (순서대로)
    type Candidate = { slot: Slot; item: GeneratedItem; q: AssembledQuestion; evidence: EvidenceChunk[]; passage?: string };
    const candidates: Candidate[] = [];
    parents.forEach((parent, pi) => {
      const mine = slots.filter((s) => s.parent.id === parent.id);
      const g = generatedBy[pi];
      if (!g) return; // 시작하지 못함: 예산 중단으로 처리된다
      if (!g.items) { for (const s of mine) setFail(s, g.error ?? "generation_error"); return; }
      const evidenceIds = new Set(g.evidence.map((e) => e.chunkId.toLowerCase()));
      const existing = existingBySubject.get(parent.subjectId) ?? [];
      const parentCorrect = parent.choices[parent.correctIndex]?.text ?? "";
      const passage = parent.passage && parent.passageText ? parent.passageText : undefined;
      mine.forEach((slot, k) => {
        const raw = g.items![k];
        if (!raw) { setFail(slot, "generation_short"); return; }
        const item: GeneratedItem = { ...raw, ...(raw.evidenceChunkIds ? { evidenceChunkIds: raw.evidenceChunkIds.filter((c) => evidenceIds.has(c.toLowerCase())) } : {}) };
        const assembled = assembleVariant({ source: { unitPath: parent.unitPath, subjectName: parent.subjectName, parentQuestionId: parent.id, passage }, item, number: slot.slot + 1 });
        if (!assembled.ok) { setFail(slot, "assemble_failed"); return; }
        const dup = isDuplicateVariant({ prompt: assembled.data.prompt, correctChoiceText: item.choices[item.correctIndex].text }, { prompt: parent.prompt, correctChoiceText: parentCorrect }, existing);
        if (dup.duplicate) { setFail(slot, dup.code); return; }
        existing.push({ prompt: assembled.data.prompt });
        candidates.push({ slot, item, q: assembled.data, evidence: g.evidence, passage });
      });
    });

    // 4c. 검증 (병렬)
    const passed: Passed[] = [];
    await Promise.all(candidates.map(async (c) => {
      if (!canStartCall()) { setFail(c.slot, "not_started"); return; }
      const judged = await deps.judge.judge({ item: c.item, evidence: c.evidence, promptVersion: VARIANT_PROMPT_VERSION, model: deps.models.judge, timeoutMs: callTimeout(), ...(c.passage ? { passage: c.passage } : {}) });
      if (!judged.ok) {
        if (hasUsage(judged.usage)) await record(judged.usage, "judge", c.slot.slot);
        setFail(c.slot, "judge_error");
        return;
      }
      await record(judged.data.usage, "judge", c.slot.slot);
      const resp = parseJudgeResponse(judged.data.raw);
      if (!resp.ok) { setFail(c.slot, "judge_invalid"); return; }
      const verdict = decideVerdict({ correctIndex: c.item.correctIndex, targetDifficulty: c.slot.parent.difficulty, hasEvidence: c.evidence.length > 0, isPassage: c.passage !== undefined }, resp.data);
      if (!verdict.pass) { setFail(c.slot, verdict.code); return; }
      passed.push({ slot: c.slot.slot, parent: c.slot.parent, q: c.q });
    }));
    passed.sort((a, b) => a.slot - b.slot);

    // 생성 단계에서 시작하지 못한 원 문항이 있거나 예산을 넘겼으면 하나도 저장하지 않는다(원장은 실제 쓴 만큼)
    if (generatedBy.some((g) => g === null) && !abort) stop("time_budget", "시간이 오래 걸려 중단했어요. 다시 시도해 주세요");
    if (exceeded()) return await abortRun();

    // 5. 통과분만 개인 세트에 저장 (UG30). 과목·단원이 같은 것끼리 한 번에
    const setIds: string[] = [];
    const groups = new Map<string, Passed[]>();
    for (const p of passed) {
      const key = `${p.parent.subjectId}\u0000${(p.parent.unitPath ?? []).join("\u0001")}`;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const date = deps.clock.now().toISOString().slice(0, 10);
    for (const group of groups.values()) {
      const { parent } = group[0];
      for (let from = 0; from < group.length; from += ADD_BATCH) {
        const chunk = group.slice(from, from + ADD_BATCH);
        // 저장 도중 예산을 넘기면 남은 묶음은 저장하지 않는다(이미 저장한 것은 되돌릴 수 없어 결과에 그대로 알린다)
        if (elapsed() >= VARIANT_BUDGET_MS) {
          for (const p of chunk) results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, verdict: "fail", reasonCode: "time_budget", attempt: 1 });
          continue;
        }
        const items: PersonalQuestionInput[] = chunk.map((p) => toPersonalQuestionInput(p.q));
        const saved = await deps.personal.addPersonalQuestions({ subjectId: personalBySubject.get(parent.subjectId)!, setTitle: `변형 문항 ${date}`, unitPath: parent.unitPath ?? [], items });
        if (!saved.ok) {
          for (const p of chunk) results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, verdict: "fail", reasonCode: "save_failed", attempt: 1 });
          continue;
        }
        if (!setIds.includes(saved.data.setId)) setIds.push(saved.data.setId);
        const skipped = new Map(saved.data.skipped.map((s) => [s.index, s.reason]));
        // inserted 는 건너뛴 것을 뺀 입력 순서대로 온다 (catalog.add_personal_questions)
        let next = 0;
        chunk.forEach((p, i) => {
          const why = skipped.get(i);
          if (why !== undefined) { results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, verdict: "fail", reasonCode: why, attempt: 1 }); return; }
          results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, questionId: saved.data.inserted[next++], verdict: "pass", attempt: 1 });
        });
      }
    }

    for (const s of slots) if (!results.has(s.slot)) setFail(s, "not_processed");
    const fin = await safeFinish("done");
    if (!fin.ok) return fail("internal", fin.error);
    const out = fromView({ id: jobId, status: "done", spentUsd: spent, items: [...results.values()] }, false, hasPassage);
    return ok({ ...out, setIds, ...(fin.data.warning ? { warnings: [fin.data.warning] } : {}) });
  } catch (e) {
    for (const s of slots) if (!results.has(s.slot)) setFail(s, "internal");
    await safeFinish("failed", "internal");
    return fail("internal", `예기치 못한 오류: ${e instanceof Error ? e.message : String(e)}`);
  }
}
