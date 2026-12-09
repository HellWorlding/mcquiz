import { describe, expect, it } from "vitest";
import { ok } from "@/shared/result";
import { parseGenerated } from "../domain/generated-item";
import { parseJudgeResponse } from "../domain/judge-response";
import { decideVerdict } from "../domain/verdict";
import { assembleVariant } from "./assemble";
import { toPersonalQuestionInput } from "./personal-input";
import { fakeAuthoring, owner } from "./fakes.test-util";
import type { SourceQuestion } from "./ports";

const parent: SourceQuestion = {
  id: "q1", subjectId: "s1", subjectName: "과목", prompt: "원 문항", choices: [{ text: "가" }, { text: "나" }, { text: "다" }, { text: "라" }], correctIndex: 1, passage: false,
};
const generated = { items: [{ prompt: "변형 문항", choices: [{ text: "A" }, { text: "B" }, { text: "C" }, { text: "D" }], correctIndex: 2, explanation: "해설" }] };
const judged = { solvedIndex: 2, uniqueAnswer: true, distractorsPlausible: true, evidenceSupports: null, difficultyEstimate: 2, explanationConsistent: true, passageDependent: null };
const usage = { inputTokens: 1000, outputTokens: 500 };
const admitInput = { owner: owner.id, kind: "variant" as const, idempotencyKey: "k1", params: {}, genModel: "g", judgeModel: "j", promptVersion: "v1", estimatedUsd: 0.01, maxUsd: 0.02 };

describe("포트 가짜 스모크 (use case 아님)", () => {
  it("접수 → 생성 → 판정 → 저장 흉내", async () => {
    const f = fakeAuthoring({ questions: [parent], generate: [ok({ raw: generated, usage })], judge: [ok({ raw: judged, usage })] });
    const d = f.deps;
    const adm = await d.jobs.admit(admitInput);
    expect(adm.ok).toBe(true);
    if (!adm.ok) return;
    expect(adm.data.reused).toBe(false);
    expect((await d.jobs.admit(admitInput))).toMatchObject({ ok: true, data: { jobId: adm.data.jobId, reused: true } });
    await d.jobs.start(owner.id, adm.data.jobId);

    const qs = await d.questions.getQuestions(["q1"]);
    if (!qs.ok) throw new Error(qs.error);
    const ev = await d.evidence.evidenceFor(qs.data[0], 3);
    const g = await d.generation.generateVariants({ parent: qs.data[0], count: 1, evidence: ev.ok ? ev.data : [], promptVersion: "v1", model: d.models.generate });
    if (!g.ok) throw new Error(g.error);
    const cost = await d.jobs.recordCost(owner.id, adm.data.jobId, { step: "generate", attempt: 1, seq: 1, model: d.models.generate, ...g.data.usage, unitInputUsdPer1M: 1, unitOutputUsdPer1M: 4 });
    expect(cost).toEqual(ok(0.003));

    const items = parseGenerated(g.data.raw);
    if (!items.ok) throw new Error(items.error);
    const item = items.data[0];
    const j = await d.judge.judge({ item, evidence: [], promptVersion: "v1", model: d.models.judge });
    if (!j.ok) throw new Error(j.error);
    const jr = parseJudgeResponse(j.data.raw);
    if (!jr.ok) throw new Error(jr.error);
    expect(decideVerdict({ correctIndex: item.correctIndex, hasEvidence: false, isPassage: false }, jr.data)).toEqual({ pass: true });

    const asm = assembleVariant({ source: { subjectName: "과목", parentQuestionId: "q1" }, item, number: 1 });
    if (!asm.ok) throw new Error(asm.error);
    const subj = await d.personal.ensurePersonalSubject("s1");
    if (!subj.ok) throw new Error(subj.error);
    const saved = await d.personal.addPersonalQuestions({ subjectId: subj.data, setTitle: "변형", unitPath: [], items: [toPersonalQuestionInput(asm.data)] });
    expect(saved).toMatchObject({ ok: true, data: { inserted: ["pq-1"], skipped: [] } });
    await d.jobs.addItems(adm.data.jobId, [{ slot: 1, parentQuestionId: "q1", questionId: "pq-1", verdict: "pass", attempt: 1 }]);
    await d.jobs.finish(owner.id, adm.data.jobId, "done");
    const mine = await d.jobs.getMine(owner.id, adm.data.jobId);
    expect(mine).toMatchObject({ ok: true, data: { status: "done", items: [{ questionId: "pq-1" }] } });
    expect(await d.personal.deleteUnrecorded(["pq-1"])).toEqual(ok(1));
  });

  it("admit 한도 거부: 진행 중 작업이 있으면 concurrent, 상한 초과면 user_cap", async () => {
    const f = fakeAuthoring();
    expect((await f.deps.jobs.admit(admitInput)).ok).toBe(true);
    expect(await f.deps.jobs.admit({ ...admitInput, idempotencyKey: "k2" })).toMatchObject({ ok: false, code: "concurrent" });
    const g = fakeAuthoring();
    expect(await g.deps.jobs.admit({ ...admitInput, maxUsd: 99 })).toMatchObject({ ok: false, code: "user_cap" });
  });

  it.each([
    ["breaker", { breakerOn: true }],
    ["daily_cap", { usage: { dailyCount: 20 } }],
    ["global_cap", { usage: { globalMonthSpentUsd: 15 } }],
  ] as const)("admit 거부: %s", async (code, o) => {
    expect(await fakeAuthoring(o).deps.jobs.admit(admitInput)).toMatchObject({ ok: false, code });
  });

  it("recordCost 는 이번 호출 금액·멱등·마감 뒤 거부, finish 뒤 상태 고정", async () => {
    const f = fakeAuthoring();
    const a = await f.deps.jobs.admit(admitInput);
    if (!a.ok) throw new Error("admit");
    const c = { step: "generate" as const, attempt: 1, seq: 1, model: "g", inputTokens: 1000, outputTokens: 500, unitInputUsdPer1M: 1, unitOutputUsdPer1M: 4 };
    expect(await f.deps.jobs.recordCost(owner.id, a.data.jobId, c)).toEqual(ok(0.003));
    expect(await f.deps.jobs.recordCost(owner.id, a.data.jobId, { ...c, inputTokens: 9999 })).toEqual(ok(0.003));
    expect(await f.deps.jobs.recordCost(owner.id, a.data.jobId, { ...c, seq: 2 })).toEqual(ok(0.003));
    await f.deps.jobs.finish(owner.id, a.data.jobId, "done");
    await f.deps.jobs.finish(owner.id, a.data.jobId, "failed", "x");
    expect(await f.deps.jobs.getMine(owner.id, a.data.jobId)).toMatchObject({ data: { status: "done" } });
    expect(await f.deps.jobs.recordCost(owner.id, a.data.jobId, c)).toEqual(ok(0.003));
    expect(await f.deps.jobs.recordCost(owner.id, a.data.jobId, { ...c, seq: 3 })).toEqual({ ok: false, error: "job_finished" });
  });

  it("promptsInSubject 는 과목별로 구분", async () => {
    const f = fakeAuthoring({ prompts: { s1: ["가"], s2: ["나"] } });
    expect(await f.deps.questions.promptsInSubject("s2")).toEqual(ok(["나"]));
  });
});
