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
export const VARIANT_PROMPT_VERSION = "variant-v1";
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
  spentUsd: number;
  hasPassage: boolean;
};

export type VariantFailureCode = AdmissionCode | VariantRequestErrorCode | "guest" | "bad_request" | "read_failed" | "in_progress" | "time_budget" | "cost_budget" | "ledger_error" | "save_failed" | "internal";

export type CreateVariantsResult = Result<CreateVariantsOutput> | AuthoringFailure<VariantFailureCode>;

const fail = (code: VariantFailureCode, error: string) => failure(code, error);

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
  const overTime = () => deps.clock.now().getTime() - startedAt >= VARIANT_BUDGET_MS;

  // 1. 원 문항 읽기 + 요청 검증 (모델 호출 전)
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

  const started = await deps.jobs.start(user.id, jobId);
  if (!started.ok) return fail("internal", started.error);

  // 슬롯 = 요청 순서대로 펼친 변형 한 개
  const slots: Slot[] = [];
  for (const it of reqItems) for (let k = 0; k < it.count; k++) slots.push({ slot: slots.length, parent: byId.get(it.questionId)! });

  let spent = 0;
  let abort: { code: VariantFailureCode; message: string } | null = null;
  const results = new Map<number, JobItemInput>();
  const setFail = (slot: Slot, reasonCode: string) => results.set(slot.slot, { slot: slot.slot, parentQuestionId: slot.parent.id, verdict: "fail", reasonCode, attempt: 1 });

  const record = async (usage: { inputTokens: number; outputTokens: number }, step: CostRecordInput["step"], seq: number) => {
    const price = step === "generate" ? deps.prices.generate : deps.prices.judge;
    const model = step === "generate" ? deps.models.generate : deps.models.judge;
    const r = await deps.jobs.recordCost(user.id, jobId, { step, attempt: 1, seq, model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, unitInputUsdPer1M: price.inputPer1M, unitOutputUsdPer1M: price.outputPer1M });
    if (!r.ok) { abort ??= { code: "ledger_error", message: r.error }; return; }
    spent += r.data;
  };
  const budgetStop = (): boolean => {
    if (abort) return true;
    if (overTime()) abort = { code: "time_budget", message: "시간이 오래 걸려 중단했어요. 다시 시도해 주세요" };
    else if (spent > est.data.maxUsd) abort = { code: "cost_budget", message: "예상 비용을 넘어 중단했어요" };
    return abort !== null;
  };

  // 3. 개인 과목 (중복 판정에 필요) — 원 문항 과목마다 하나
  const personalBySubject = new Map<string, string>();
  const existingBySubject = new Map<string, { prompt: string }[]>();
  const passed: Passed[] = [];
  const finishWith = async (status: "done" | "failed", errorCode?: string) => {
    // 못 끝낸 슬롯도 사유를 남긴다
    for (const s of slots) if (!results.has(s.slot)) setFail(s, errorCode ?? "not_processed");
    await deps.jobs.addItems(jobId, [...results.values()].sort((a, b) => a.slot - b.slot));
    await deps.jobs.finish(user.id, jobId, status, errorCode);
  };

  for (const s of slots.filter((x, i, arr) => arr.findIndex((y) => y.parent.id === x.parent.id) === i)) {
    const sid = s.parent.subjectId;
    if (personalBySubject.has(sid)) continue;
    const p = await deps.personal.ensurePersonalSubject(sid);
    if (!p.ok) { await finishWith("failed", "save_failed"); return fail("save_failed", p.error); }
    personalBySubject.set(sid, p.data);
    const prompts = await deps.questions.promptsInSubject(p.data);
    existingBySubject.set(sid, prompts.ok ? prompts.data.map((prompt) => ({ prompt })) : []);
  }

  // 4. 원 문항마다 생성 → 조립 → 중복 → 검증
  const parents = reqItems.map((r) => byId.get(r.questionId)!);
  for (let pi = 0; pi < parents.length && !budgetStop(); pi++) {
    const parent = parents[pi];
    const mine = slots.filter((s) => s.parent.id === parent.id);
    const ev = await deps.evidence.evidenceFor(parent, EVIDENCE_LIMIT);
    const evidence: EvidenceChunk[] = ev.ok ? ev.data : [];
    const evidenceIds = new Set(evidence.map((e) => e.chunkId.toLowerCase()));

    const generated = await deps.generation.generateVariants({
      parent: { prompt: parent.prompt, choices: parent.choices, correctIndex: parent.correctIndex, explanation: parent.explanation, difficulty: parent.difficulty, unitPath: parent.unitPath, subjectName: parent.subjectName },
      count: mine.length,
      evidence,
      promptVersion: VARIANT_PROMPT_VERSION,
      model: deps.models.generate,
    });
    if (!generated.ok) { for (const s of mine) setFail(s, "generation_error"); continue; }
    await record(generated.data.usage, "generate", pi);
    const parsed = parseGenerated(generated.data.raw, { maxItems: mine.length });
    if (!parsed.ok) { for (const s of mine) setFail(s, "generation_invalid"); continue; }

    const existing = existingBySubject.get(parent.subjectId) ?? [];
    const parentCorrect = parent.choices[parent.correctIndex]?.text ?? "";
    const passageText = parent.passage && parent.passageText ? parent.passageText : undefined;

    for (let k = 0; k < mine.length; k++) {
      const slot = mine[k];
      const raw = parsed.data[k];
      if (!raw) { setFail(slot, "generation_short"); continue; }
      if (budgetStop()) break;
      const item: GeneratedItem = { ...raw, ...(raw.evidenceChunkIds ? { evidenceChunkIds: raw.evidenceChunkIds.filter((c) => evidenceIds.has(c.toLowerCase())) } : {}) };

      const assembled = assembleVariant({ source: { unitPath: parent.unitPath, subjectName: parent.subjectName, parentQuestionId: parent.id, passage: passageText }, item, number: slot.slot + 1 });
      if (!assembled.ok) { setFail(slot, "assemble_failed"); continue; }
      const dup = isDuplicateVariant({ prompt: assembled.data.prompt, correctChoiceText: item.choices[item.correctIndex].text }, { prompt: parent.prompt, correctChoiceText: parentCorrect }, existing);
      if (dup.duplicate) { setFail(slot, dup.code); continue; }

      const judged = await deps.judge.judge({ item, evidence, promptVersion: VARIANT_PROMPT_VERSION, model: deps.models.judge });
      if (!judged.ok) { setFail(slot, "judge_error"); continue; }
      await record(judged.data.usage, "judge", slot.slot);
      const resp = parseJudgeResponse(judged.data.raw);
      if (!resp.ok) { setFail(slot, "judge_invalid"); continue; }
      const verdict = decideVerdict({ correctIndex: item.correctIndex, targetDifficulty: parent.difficulty, hasEvidence: evidence.length > 0, isPassage: passageText !== undefined }, resp.data);
      if (!verdict.pass) { setFail(slot, verdict.code); continue; }

      existing.push({ prompt: assembled.data.prompt });
      passed.push({ slot: slot.slot, parent, q: assembled.data });
    }
  }

  // 시간·비용 예산을 넘기면 하나도 저장하지 않는다(원장은 실제 쓴 만큼)
  if (budgetStop()) {
    const a = abort as { code: VariantFailureCode; message: string } | null;
    await finishWith("failed", a?.code ?? "time_budget");
    return fail(a?.code ?? "time_budget", a?.message ?? "중단했어요");
  }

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
      const items: PersonalQuestionInput[] = chunk.map((p) => toPersonalQuestionInput(p.q));
      const saved = await deps.personal.addPersonalQuestions({ subjectId: personalBySubject.get(parent.subjectId)!, setTitle: `변형 문항 ${date}`, unitPath: parent.unitPath ?? [], items });
      if (!saved.ok) {
        for (const p of chunk) results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, verdict: "fail", reasonCode: "save_failed", attempt: 1 });
        continue;
      }
      if (!setIds.includes(saved.data.setId)) setIds.push(saved.data.setId);
      const skipped = new Set(saved.data.skipped.map((s) => s.index));
      let next = 0;
      chunk.forEach((p, i) => {
        if (skipped.has(i)) { results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, verdict: "fail", reasonCode: "duplicate_in_personal", attempt: 1 }); return; }
        results.set(p.slot, { slot: p.slot, parentQuestionId: p.parent.id, questionId: saved.data.inserted[next++], verdict: "pass", attempt: 1 });
      });
    }
  }

  await finishWith("done");
  const out = fromView({ id: jobId, status: "done", spentUsd: spent, items: [...results.values()] }, false, hasPassage);
  return ok({ ...out, setIds });
}
