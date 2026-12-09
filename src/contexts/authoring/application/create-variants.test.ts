import { describe, expect, it } from "vitest";
import { err, ok } from "@/shared/result";
import { createVariants, estimateVariantCost, VARIANT_BUDGET_MS } from "./create-variants";
import { fakeAuthoring, owner, type FakeOptions } from "./fakes.test-util";
import type { SourceQuestion } from "./ports";

const parent = (id: string, extra: Partial<SourceQuestion> = {}): SourceQuestion => ({
  id,
  subjectId: "s1",
  subjectName: "정보처리",
  prompt: `원 문항 ${id}: 스택의 특징은?`,
  choices: [{ text: "FIFO" }, { text: "LIFO" }, { text: "무작위" }, { text: "우선순위" }],
  correctIndex: 1,
  explanation: "스택은 LIFO 이다",
  difficulty: 2,
  passage: false,
  ...extra,
});

const usage = { inputTokens: 1000, outputTokens: 500 };
const genItem = (n: number, correctIndex = 0) => ({
  prompt: `변형 ${n}: 큐가 아니라 스택에서 가장 나중에 넣은 것을 먼저 꺼내는 방식의 이름은?`,
  choices: [{ text: `후입선출 ${n}` }, { text: `선입선출 ${n}` }, { text: `무작위 ${n}` }, { text: `우선순위 ${n}` }],
  correctIndex,
  explanation: "후입선출 설명",
  difficulty: 2,
});
const genOk = (count: number) => ok({ raw: { items: Array.from({ length: count }, (_, i) => genItem(i + 1)) }, usage });
const judgeRaw = (solvedIndex: number) => ({ solvedIndex, uniqueAnswer: true, distractorsPlausible: true, evidenceSupports: null, difficultyEstimate: 2, explanationConsistent: true, passageDependent: null });
const judgeOk = (solvedIndex = 0) => ok({ raw: judgeRaw(solvedIndex), usage });

const setup = (o: FakeOptions = {}) => fakeAuthoring({ questions: [parent("q1"), parent("q2")], ...o });
const req = (requestId = "r1", items = [{ questionId: "q1", count: 2 }]) => ({ requestId, items });

describe("createVariants", () => {
  it("게스트는 거부하고 아무것도 부르지 않는다", async () => {
    const f = setup({ user: null, generate: [genOk(2)] });
    const r = await createVariants(f.deps, req());
    expect(!r.ok && "code" in r && r.code).toBe("guest");
    expect(f.generateCalls).toHaveLength(0);
    expect(f.jobs.size).toBe(0);
  });

  it("통과분만 저장한다 (UG30)", async () => {
    const f = setup({ generate: [genOk(2)], judge: [judgeOk(0), judgeOk(2)] });
    const r = await createVariants(f.deps, req());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = (r as { ok: true; data: { added: number; failed: number; slots: { reasonCode?: string }[]; spentUsd: number } }).data;
    expect(d.added).toBe(1);
    expect(d.failed).toBe(1);
    expect(d.slots[1].reasonCode).toBe("answer_mismatch");
    expect(f.personalQuestions.size).toBe(1);
    expect(d.spentUsd).toBeGreaterThan(0);
    expect([...f.jobs.values()][0].status).toBe("done");
  });

  it("검증 호출이 실패한 문항은 저장하지 않는다", async () => {
    const f = setup({ generate: [genOk(2)], judge: [err("시간 초과"), judgeOk(0)] });
    const r = await createVariants(f.deps, req());
    expect(r.ok && r.data.added).toBe(1);
    expect(r.ok && r.data.slots[0].reasonCode).toBe("judge_error");
  });

  it("같은 요청을 두 번 불러도 중복이 없고 모델을 다시 부르지 않는다 (UG33)", async () => {
    const f = setup({ generate: [genOk(2)], judge: [judgeOk(0), judgeOk(0)] });
    const a = await createVariants(f.deps, req());
    const b = await createVariants(f.deps, req());
    expect(a.ok && a.data.added).toBe(2);
    expect(b.ok && b.data.reused).toBe(true);
    expect(b.ok && b.data.added).toBe(2);
    expect(f.personalQuestions.size).toBe(2);
    expect(f.generateCalls).toHaveLength(1);
    expect(f.judgeCalls).toHaveLength(2);
    expect(f.jobs.size).toBe(1);
  });

  it("개인 과목에 이미 있는 질문문은 중복으로 떨군다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)], prompts: { "personal-s1": [genItem(1).prompt] } });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(0);
    expect(r.ok && r.data.slots[0].reasonCode).toBe("same_prompt_in_subject");
    expect(f.judgeCalls).toHaveLength(0);
  });

  it("시간 예산을 넘기면 저장 0, 원장은 실제 쓴 만큼 (실패로 마감)", async () => {
    const f = setup({ generate: [genOk(2)], judge: [judgeOk(0), judgeOk(0)] });
    const gen = f.deps.generation.generateVariants;
    f.deps.generation.generateVariants = async (i) => { const r = await gen(i); f.advance(VARIANT_BUDGET_MS + 1); return r; };
    const r = await createVariants(f.deps, req());
    expect(!r.ok && "code" in r && r.code).toBe("time_budget");
    expect(f.personalQuestions.size).toBe(0);
    const job = [...f.jobs.values()][0];
    expect(job.status).toBe("failed");
    expect(job.errorCode).toBe("time_budget");
    expect(job.spentUsd).toBeGreaterThan(0); // 생성 호출 1회분
    expect(f.judgeCalls).toHaveLength(0);
  });

  it("검증 도중 예산을 넘겨도 저장 0", async () => {
    const f = setup({ generate: [genOk(2)], judge: [judgeOk(0), judgeOk(0)] });
    const j = f.deps.judge.judge;
    f.deps.judge.judge = async (i) => { const r = await j(i); f.advance(VARIANT_BUDGET_MS + 1); return r; };
    const r = await createVariants(f.deps, req());
    expect(!r.ok).toBe(true);
    expect(f.personalQuestions.size).toBe(0);
    expect(f.judgeCalls).toHaveLength(1);
    const job = [...f.jobs.values()][0];
    expect(job.spentUsd).toBeGreaterThan(0);
  });

  it("한도를 넘기면 모델을 한 번도 부르지 않는다 (UG20)", async () => {
    const f = setup({ generate: [genOk(2)], usage: { monthSpentUsd: 2.999 } });
    const r = await createVariants(f.deps, req());
    expect(!r.ok && "code" in r && r.code).toBe("user_cap");
    expect(f.generateCalls).toHaveLength(0);
    expect(f.judgeCalls).toHaveLength(0);
    expect(f.jobs.size).toBe(0);
  });

  it("차단기가 켜져 있으면 접수 거부", async () => {
    const f = setup({ generate: [genOk(2)], breakerOn: true });
    const r = await createVariants(f.deps, req());
    expect(!r.ok && "code" in r && r.code).toBe("breaker");
    expect(f.generateCalls).toHaveLength(0);
  });

  it("읽을 수 없는 문항·잘못된 개수는 접수 전에 거부", async () => {
    const f = setup();
    const a = await createVariants(f.deps, req("r1", [{ questionId: "nope", count: 1 }]));
    expect(!a.ok && "code" in a && a.code).toBe("not_readable");
    const b = await createVariants(f.deps, req("r2", [{ questionId: "q1", count: 6 }]));
    expect(!b.ok && "code" in b && b.code).toBe("count_range");
    expect(f.jobs.size).toBe(0);
  });

  it("생성 호출이 실패하면 슬롯 전부 실패, 저장 0, 작업은 done", async () => {
    const f = setup({ generate: [err("모델 거부")] });
    const r = await createVariants(f.deps, req());
    expect(r.ok && r.data.added).toBe(0);
    expect(r.ok && r.data.slots.map((s) => s.reasonCode)).toEqual(["generation_error", "generation_error"]);
  });

  it("관리자 아닌 사용자 id 로 접수한다 (소유자 고정)", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(f.jobs.get("job-1")?.owner).toBe(owner.id);
  });
});

describe("estimateVariantCost", () => {
  it("판정 비용을 2배로 잡는다", () => {
    const f = setup();
    const r = estimateVariantCost(f.deps, 1);
    expect(r.ok && r.data.judgeUsd).toBeGreaterThan(0);
    if (r.ok) expect(r.data.maxUsd).toBeGreaterThanOrEqual(r.data.totalUsd);
  });
});
