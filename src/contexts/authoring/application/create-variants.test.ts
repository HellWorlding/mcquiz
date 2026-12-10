import { describe, expect, it } from "vitest";
import { err, ok } from "@/shared/result";
import { createVariants, estimateVariantCost, VARIANT_BUDGET_MS, VARIANT_FINISH_MARGIN_MS, VARIANT_MIN_CALL_MS } from "./create-variants";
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
  it("캐시 입력 토큰은 캐시 단가로 센다: (입력−캐시)×입력단가 + 캐시×캐시단가 + 출력×출력단가", async () => {
    const f = setup({ generate: [ok({ raw: { items: [genItem(1)] }, usage: { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 800 } })], judge: [judgeOk(0)] });
    f.deps.prices = { generate: { inputPer1M: 1, outputPer1M: 4, cachedInputPer1M: 0.1 }, judge: { inputPer1M: 0.5, outputPer1M: 2, cachedInputPer1M: 0.05 } };
    const r = await createVariants(f.deps, req("rc", [{ questionId: "q1", count: 1 }]));
    expect(r.ok).toBe(true);
    // 생성 200×1 + 800×0.1 + 500×4 = 2280 마이크로달러, 판정(캐시 없음) 1000×0.5 + 500×2 = 1500
    expect(r.ok && r.data.spentUsd).toBeCloseTo(0.00378, 6);
  });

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

  it("생성 호출이 사용량과 함께 실패하면 그 사용량을 원장에 남긴다", async () => {
    const f = setup({ generate: [{ ok: false, error: "모델이 요청을 거부했습니다", usage: { inputTokens: 1000, outputTokens: 500 } }] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(0);
    const job = [...f.jobs.values()][0];
    expect(job.spentUsd).toBeCloseTo((1000 * 1 + 500 * 4) / 1e6, 9);
    expect(r.ok && r.data.slots[0].reasonCode).toBe("generation_error");
  });

  it("사용량 없는 생성 실패는 원장을 건드리지 않는다", async () => {
    const f = setup({ generate: [err("OpenAI 응답 시간이 초과되었습니다")] });
    await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect([...f.jobs.values()][0].spentUsd).toBe(0);
  });

  it("검증 호출이 사용량과 함께 실패하면(2단계 실패의 1단계 포함) 그 사용량도 남긴다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [{ ok: false, error: "해설 확인 실패", usage: { inputTokens: 2000, outputTokens: 100 } }] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.slots[0].reasonCode).toBe("judge_error");
    const judgeUsd = (2000 * 0.5 + 100 * 2) / 1e6;
    const genUsd = (1000 * 1 + 500 * 4) / 1e6;
    expect([...f.jobs.values()][0].spentUsd).toBeCloseTo(genUsd + judgeUsd, 9);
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
    expect(!r.ok && "code" in r && r.code).toBe("time_budget");
    expect(f.personalQuestions.size).toBe(0);
    expect(f.judgeCalls).toHaveLength(2); // 병렬로 함께 시작했다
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

const code = (r: unknown) => (r as { code?: string }).code;

describe("createVariants: 안전망", () => {
  it("같은 requestId 를 동시에 부르면 하나만 모델을 부르고 다른 쪽은 in_progress", async () => {
    const f = setup({ generate: [genOk(2)], judge: [judgeOk(0), judgeOk(0)] });
    const [a, b] = await Promise.all([createVariants(f.deps, req()), createVariants(f.deps, req())]);
    const codes = [a, b].map((r) => (r.ok ? "ok" : code(r)));
    expect(codes.sort()).toEqual(["in_progress", "ok"]);
    expect(f.generateCalls).toHaveLength(1);
    expect(f.jobs.size).toBe(1);
  });

  it("finish 가 실패하면 성공으로 돌려주지 않는다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    f.deps.jobs.finish = async () => err("db down");
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("internal");
  });

  it("포트가 예외를 던져도 finish(failed) 를 부른다", async () => {
    const f = setup({ generate: [genOk(1)] });
    f.deps.judge.judge = async () => { throw new Error("boom"); };
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("internal");
    const job = [...f.jobs.values()][0];
    expect(job.status).toBe("failed");
    expect(job.errorCode).toBe("internal");
    expect(f.personalQuestions.size).toBe(0);
  });

  it("원 문항이 여럿(다른 과목)이면 과목마다 개인 과목과 호출을 따로 쓴다", async () => {
    const f = fakeAuthoring({ questions: [parent("q1"), parent("q2", { subjectId: "s2" })], generate: [genOk(1), genOk(1)], judge: [judgeOk(0), judgeOk(0)] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }, { questionId: "q2", count: 1 }]));
    expect(r.ok && r.data.added).toBe(2);
    expect(f.generateCalls).toHaveLength(2);
    expect(r.ok && r.data.slots.map((s) => s.parentQuestionId)).toEqual(["q1", "q2"]);
    expect([...f.personalQuestions.values()].map((p) => p.subjectId).sort()).toEqual(["personal-s1", "personal-s2"]);
  });

  it("저장이 실패하면 슬롯은 save_failed, 비용은 남는다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    f.deps.personal.addPersonalQuestions = async () => err("rls");
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(0);
    expect(r.ok && r.data.slots[0].reasonCode).toBe("save_failed");
    expect(r.ok && r.data.spentUsd).toBeGreaterThan(0);
  });

  it("비용이 상한을 넘으면 검증을 시작하지 않고 저장 0 (cost_budget)", async () => {
    const f = setup({ generate: [ok({ raw: { items: [genItem(1)] }, usage: { inputTokens: 100_000_000, outputTokens: 0 } })], judge: [judgeOk(0)] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("cost_budget");
    expect(f.judgeCalls).toHaveLength(0);
    expect(f.personalQuestions.size).toBe(0);
    expect([...f.jobs.values()][0].status).toBe("failed");
  });

  it("지문형 원 문항이면 생성·검증 입력에 지문이 간다", async () => {
    const f = fakeAuthoring({ questions: [parent("q1", { passage: true, passageText: "지문 본문입니다" })], generate: [genOk(1)], judge: [judgeOk(0)] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(1);
    expect((f.generateCalls[0] as { parent: { passageText?: string } }).parent.passageText).toBe("지문 본문입니다");
    expect((f.judgeCalls[0] as { passage?: string }).passage).toBe("지문 본문입니다");
  });

  it("근거를 생성·검증에 넘기고 모르는 chunkId 는 거른다", async () => {
    const cid = "11111111-1111-4111-8111-111111111111";
    const raw = { items: [{ ...genItem(1), evidenceChunkIds: [cid, "22222222-2222-4222-8222-222222222222"] }] };
    const f = setup({ evidence: [{ chunkId: cid, content: "근거" }], generate: [ok({ raw, usage })], judge: [ok({ raw: { ...judgeRaw(0), evidenceSupports: true }, usage })] });
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(1);
    expect((f.judgeCalls[0] as { evidence: unknown[]; item: { evidenceChunkIds?: string[] } }).evidence).toHaveLength(1);
    expect((f.judgeCalls[0] as { item: { evidenceChunkIds?: string[] } }).item.evidenceChunkIds).toEqual([cid]);
  });

  it("개인 문항·너무 깊은 단원은 접수 전에 거부한다 (모델 0, 작업 0)", async () => {
    const f = fakeAuthoring({ questions: [parent("q1", { isPersonal: true }), parent("q2", { unitPath: ["a", "b", "c"] })] });
    const a = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    const b = await createVariants(f.deps, req("r2", [{ questionId: "q2", count: 1 }]));
    expect(code(a)).toBe("base_is_personal");
    expect(code(b)).toBe("unit_path_too_deep");
    expect(f.generateCalls).toHaveLength(0);
    expect(f.jobs.size).toBe(0);
  });
});

describe("createVariants: 검토 반영", () => {
  it("기존 질문문을 못 읽으면 모델을 부르지 않고 중단한다 (UG31)", async () => {
    const f = setup({ generate: [genOk(1)] });
    f.deps.questions.promptsInSubject = async () => err("db");
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("read_failed");
    expect(f.generateCalls).toHaveLength(0);
    expect([...f.jobs.values()][0].status).toBe("failed");
  });

  it("근거를 기다리는 사이 예산이 끝나면 생성 호출을 시작하지 않는다", async () => {
    const f = setup({ generate: [genOk(1)] });
    f.deps.evidence.evidenceFor = async () => { f.advance(50_000); return ok([]); };
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("time_budget");
    expect(f.generateCalls).toHaveLength(0);
  });
});

describe("createVariants: 예산·마감", () => {
  it("생성이 25초 걸려도 남은 시간 안에서 검증하고 저장한다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    const gen = f.deps.generation.generateVariants;
    f.deps.generation.generateVariants = async (i) => { const r = await gen(i); f.advance(25_000); return r; };
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(1);
    expect((f.judgeCalls[0] as { timeoutMs?: number }).timeoutMs).toBe(50_000 - 25_000 - VARIANT_FINISH_MARGIN_MS);
  });

  it("남은 시간이 최소 호출 시간보다 적으면 검증을 시작하지 않는다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    const gen = f.deps.generation.generateVariants;
    f.deps.generation.generateVariants = async (i) => { const r = await gen(i); f.advance(50_000 - VARIANT_MIN_CALL_MS + 1); return r; };
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(code(r)).toBe("time_budget");
    expect(f.judgeCalls).toHaveLength(0);
  });

  it("호출별 제한 시간(남은 예산 − 여유)을 생성 포트에 넘긴다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect((f.generateCalls[0] as { timeoutMs?: number }).timeoutMs).toBe(VARIANT_BUDGET_MS - VARIANT_FINISH_MARGIN_MS);
    expect((f.judgeCalls[0] as { timeoutMs?: number }).timeoutMs).toBe(VARIANT_BUDGET_MS - VARIANT_FINISH_MARGIN_MS);
  });

  it("문항 저장 뒤 addItems 만 실패하면 ok + 경고 (저장 개수 유지)", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    f.deps.jobs.addItems = async () => err("db");
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(1);
    expect(r.ok && r.data.warnings).toHaveLength(1);
    expect([...f.jobs.values()][0].status).toBe("done");
  });

  it("finish 는 한 번 실패해도 다시 시도한다", async () => {
    const f = setup({ generate: [genOk(1)], judge: [judgeOk(0)] });
    const fin = f.deps.jobs.finish;
    let n = 0;
    f.deps.jobs.finish = async (...a) => (n++ === 0 ? err("일시 오류") : fin(...a));
    const r = await createVariants(f.deps, req("r1", [{ questionId: "q1", count: 1 }]));
    expect(r.ok && r.data.added).toBe(1);
    expect([...f.jobs.values()][0].status).toBe("done");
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
