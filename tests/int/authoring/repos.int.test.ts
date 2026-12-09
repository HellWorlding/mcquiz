/**
 * 조각 13 저장소 어댑터 통합 테스트 (로컬 Supabase 전용).
 * 작업 쓰기는 service_role + p_owner, 읽기는 사용자 세션(RLS). 개인 과목 쓰기는 사용자 세션으로 catalog 함수를 부른다.
 */
import { afterAll, describe, expect, it } from "vitest";
import { jobRepo } from "@/contexts/authoring/infrastructure/supabase/job.repo";
import { personalCatalog } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

const stamp = `${Date.now()}`;
const admin = serviceDb();
const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const c of cleanups.reverse()) await c();
});

const admitInput = (owner: string, key: string) => ({
  owner,
  kind: "variant" as const,
  idempotencyKey: key,
  params: { questionIds: ["x"] },
  genModel: "gen-test",
  judgeModel: "judge-test",
  promptVersion: "v-test",
  estimatedUsd: 0.002,
  maxUsd: 0.005,
});
const cost = (seq: number) => ({ step: "generate" as const, attempt: 1, seq, model: "gen-test", inputTokens: 1000, outputTokens: 500, unitInputUsdPer1M: 1, unitOutputUsdPer1M: 4 });

describe("작업 저장소 (jobRepo)", () => {
  it("소유자: 접수 → 같은 키 재사용 → 시작 → 비용(멱등) → 슬롯 → 읽기 → 마감 → 마감 뒤 새 비용 거부", async () => {
    const a = await userDb(`repo-a-${stamp}@test.local`);
    const b = await userDb(`repo-b-${stamp}@test.local`);
    cleanups.push(async () => void (await admin.schema("authoring").from("jobs").delete().in("owner_id", [a.id, b.id])));
    const repoA = jobRepo(a.db, () => admin, a.id);
    const repoB = jobRepo(b.db, () => admin, b.id);

    const first = await repoA.admit(admitInput(a.id, `k1-${stamp}`));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data).toMatchObject({ status: "queued", reused: false });
    const jobId = first.data.jobId;

    const again = await repoA.admit(admitInput(a.id, `k1-${stamp}`));
    expect(again).toEqual({ ok: true, data: { jobId, status: "queued", reused: true } });

    // 진행 중 작업이 있으면 다른 키는 concurrent (DB 코드 → 같은 사유 코드·한국어 문장)
    const second = await repoA.admit(admitInput(a.id, `k2-${stamp}`));
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.code).toBe("concurrent");
      expect(second.error).toMatch(/이미 만들고 있는 작업/);
    }

    expect(await repoA.start(a.id, jobId)).toEqual({ ok: true, data: undefined });
    const c1 = await repoA.recordCost(a.id, jobId, cost(1));
    expect(c1).toEqual({ ok: true, data: 0.003 }); // (1000*1 + 500*4) / 1e6
    expect(await repoA.recordCost(a.id, jobId, cost(1))).toEqual({ ok: true, data: 0.003 }); // 멱등

    expect(await repoA.addItems(jobId, [
      { slot: 2, verdict: "fail", reasonCode: "ambiguous", attempt: 1 },
      { slot: 1, verdict: "pass", attempt: 1 },
    ])).toEqual({ ok: true, data: undefined });
    // 같은 슬롯 재기록은 덮어쓴다
    expect((await repoA.addItems(jobId, [{ slot: 2, verdict: "pass", attempt: 2 }])).ok).toBe(true);

    const mine = await repoA.getMine(a.id, jobId);
    expect(mine.ok).toBe(true);
    if (mine.ok) {
      expect(mine.data).toMatchObject({ id: jobId, kind: "variant", status: "running", errorCode: null, estimatedUsd: 0.002, spentUsd: 0.003 });
      expect(mine.data?.items.map((i) => [i.slot, i.verdict, i.attempt])).toEqual([[1, "pass", 1], [2, "pass", 2]]);
    }
    const list = await repoA.listMine(a.id, 10);
    expect(list.ok && list.data.map((j) => j.id)).toEqual([jobId]);

    // 다른 사용자: RLS 로 0행 (owner 를 남의 id 로 넘겨도 보이지 않는다)
    expect(await repoB.getMine(b.id, jobId)).toEqual({ ok: true, data: null });
    expect(await repoB.getMine(a.id, jobId)).toEqual({ ok: true, data: null });
    expect(await repoB.listMine(a.id, 10)).toEqual({ ok: true, data: [] });
    // 남의 작업에 쓰기: DB 함수가 거부
    expect(await repoB.start(b.id, jobId)).toEqual({ ok: false, error: "작업을 찾을 수 없습니다" });
    expect(await repoB.recordCost(b.id, jobId, cost(9))).toEqual({ ok: false, error: "작업을 찾을 수 없습니다" });
    expect(await repoB.addItems(jobId, [{ slot: 5, verdict: "pass", attempt: 1 }])).toEqual({ ok: false, error: "not_owner" });
    expect(await repoB.start(a.id, jobId)).toEqual({ ok: false, error: "owner_mismatch" }); // 고정 owner 와 다른 id

    expect((await repoA.finish(a.id, jobId, "done")).ok).toBe(true);
    const done = await repoA.getMine(a.id, jobId);
    expect(done.ok && done.data).toMatchObject({ status: "done", spentUsd: 0.003 });
    expect(await repoA.recordCost(a.id, jobId, cost(2))).toEqual({ ok: false, error: "job_finished" });
    expect(await repoA.recordCost(a.id, jobId, cost(1))).toEqual({ ok: true, data: 0.003 }); // 기존 키는 마감 뒤에도 멱등
    expect(await repoA.addItems(jobId, [{ slot: 6, verdict: "pass", attempt: 1 }])).toEqual({ ok: false, error: "job_finished" });
    expect(await repoA.start(a.id, jobId)).toEqual({ ok: false, error: "job_finished" }); // 마감된 작업은 시작할 수 없다

    // 마감 뒤에는 새 작업을 받는다
    const next = await repoA.admit(admitInput(a.id, `k3-${stamp}`));
    expect(next.ok).toBe(true);
    if (next.ok) await repoA.finish(a.id, next.data.jobId, "cancelled");
  });

  it("사용자 세션으로는 한도 함수·작업 표에 직접 쓸 수 없다", async () => {
    const c = await userDb(`repo-c-${stamp}@test.local`);
    cleanups.push(async () => void (await admin.schema("authoring").from("jobs").delete().eq("owner_id", c.id)));
    // 실제로 존재하는 자기 작업으로 시도해야 거부 원인이 권한(42501)임을 구분할 수 있다
    const own = await jobRepo(c.db, () => admin, c.id).admit(admitInput(c.id, `k-${stamp}`));
    expect(own.ok).toBe(true);
    if (!own.ok) return;
    const jobId = own.data.jobId;
    const asUser = jobRepo(c.db, () => c.db, c.id); // 쓰기 클라이언트까지 세션으로 만든 잘못된 조립
    const r = await asUser.admit(admitInput(c.id, `k2-${stamp}`));
    expect(r.ok).toBe(false);
    const ins = await c.db.schema("authoring").from("job_items").insert({ job_id: jobId, slot: 1 });
    expect(ins.error?.code).toBe("42501");
    const ledgerIns = await c.db.schema("authoring").from("cost_ledger").insert({
      job_id: jobId, owner_id: c.id, step: "generate", attempt: 1, seq: 1, state: "final", amount_usd: 0.001,
    });
    expect(ledgerIns.error?.code).toBe("42501");
    const rows = await admin.schema("authoring").from("jobs").select("id").eq("owner_id", c.id);
    expect(rows.data).toEqual([{ id: jobId }]);
    const items = await admin.schema("authoring").from("job_items").select("id").eq("job_id", jobId);
    expect(items.data).toEqual([]);
  });
});

describe("개인 과목 포트 (personalCatalog)", () => {
  it("과목 만들기(멱등) → 문항 넣기(중복 건너뜀) → 기록 없는 문항 지우기, 남의 과목은 거부", async () => {
    const base = await tempSubject("public");
    cleanups.push(base.cleanup);
    const a = await userDb(`pc-a-${stamp}@test.local`);
    const b = await userDb(`pc-b-${stamp}@test.local`);
    const pa = personalCatalog(a.db);
    const pb = personalCatalog(b.db);

    const sub = await pa.ensurePersonalSubject(base.id);
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", sub.data)));
    expect(await pa.ensurePersonalSubject(base.id)).toEqual(sub);

    const item = (n: number) => ({ prompt: `개인 질문 ${n} ${stamp}`, choices: [1, 2, 3, 4].map((k) => ({ text: `선지 ${k}` })), correct: 1, difficulty: 2 as const });
    const added = await pa.addPersonalQuestions({ subjectId: sub.data, setTitle: "내 세트", unitPath: ["1강 - 테스트"], items: [item(1), item(2), item(1)] });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.data.inserted).toHaveLength(2);
    expect(added.data.skipped).toEqual([{ index: 2, reason: "duplicate_prompt" }]);

    const denied = await pb.addPersonalQuestions({ subjectId: sub.data, setTitle: "남의 세트", unitPath: [], items: [item(3)] });
    expect(denied).toEqual({ ok: false, error: "내 개인 과목이 아닙니다" });
    expect(await pb.deleteUnrecorded(added.data.inserted)).toEqual({ ok: true, data: 0 });

    expect(await pa.deleteUnrecorded([])).toEqual({ ok: true, data: 0 });
    expect(await pa.deleteUnrecorded(added.data.inserted)).toEqual({ ok: true, data: 2 });
  });
});
