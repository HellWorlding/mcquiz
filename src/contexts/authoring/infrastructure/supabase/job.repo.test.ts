import { describe, expect, it } from "vitest";
import { fromDbVerdict, jobRepo, toDbVerdict, toJobView } from "./job.repo";

const row = (over: Record<string, unknown> = {}) => ({
  id: "j1",
  kind: "variant",
  status: "running",
  error_code: null,
  estimated_usd: 0.02,
  final_usd: null,
  created_at: "2026-12-09T00:00:00Z",
  job_items: [],
  cost_ledger: [],
  ...over,
}) as unknown as Parameters<typeof toJobView>[0];

describe("작업 저장소 변환 (조각 13)", () => {
  it("판정: pass→passed, fail→rejected, DB 의 failed 는 fail 로, pending 은 결과 아님", () => {
    expect(toDbVerdict("pass")).toBe("passed");
    expect(toDbVerdict("fail")).toBe("rejected");
    expect(fromDbVerdict("passed")).toBe("pass");
    expect(fromDbVerdict("rejected")).toBe("fail");
    expect(fromDbVerdict("failed")).toBe("fail");
    expect(fromDbVerdict("pending")).toBeNull();
  });

  it("진행 중이면 원장의 final 합이 쓴 금액, 예약 행은 빼고 소수 6자리", () => {
    const v = toJobView(row({ cost_ledger: [{ state: "reserved", amount_usd: 0.05 }, { state: "final", amount_usd: 0.0001 }, { state: "final", amount_usd: 0.0002 }] }));
    expect(v.spentUsd).toBe(0.0003);
    expect(v.estimatedUsd).toBe(0.02);
  });

  it("마감되면 final_usd 를 쓴다", () => {
    expect(toJobView(row({ status: "done", final_usd: 0.004, cost_ledger: [{ state: "final", amount_usd: 1 }] })).spentUsd).toBe(0.004);
  });

  it("슬롯은 순서대로, pending 은 빠지고, 없는 값은 키가 없다", () => {
    const v = toJobView(row({
      job_items: [
        { id: "b", slot: 2, parent_question_id: "p", question_id: null, verdict: "rejected", reason_code: "ambiguous", attempt: 1 },
        { id: "c", slot: 3, parent_question_id: "p", question_id: null, verdict: "pending", reason_code: null, attempt: 1 },
        { id: "a", slot: 1, parent_question_id: "p", question_id: "q", verdict: "passed", reason_code: null, attempt: 2 },
      ],
    }));
    expect(v.items).toEqual([
      { id: "a", slot: 1, verdict: "pass", attempt: 2, parentQuestionId: "p", questionId: "q" },
      { id: "b", slot: 2, verdict: "fail", attempt: 1, parentQuestionId: "p", reasonCode: "ambiguous" },
    ]);
  });
});

describe("관리자 클라이언트 실패", () => {
  it("adminDb 가 던져도 쓰기는 Result 실패로 돌려준다", async () => {
    const repo = jobRepo({} as never, () => {
      throw new Error("no service key");
    }, "o");
    const admit = await repo.admit({ owner: "o", kind: "variant", idempotencyKey: "k", genModel: "g", judgeModel: "j", promptVersion: "v", estimatedUsd: 0.01, maxUsd: 0.02 } as never);
    expect(admit).toMatchObject({ ok: false, code: "breaker" });
    expect(await repo.start("o", "j")).toEqual({ ok: false, error: "no service key" });
    expect(await repo.finish("o", "j", "done")).toEqual({ ok: false, error: "no service key" });
    expect(await repo.addItems("j", [{ slot: 1, verdict: "pass", attempt: 1 }])).toEqual({ ok: false, error: "no service key" });
    expect(await repo.addItems("j", [])).toEqual({ ok: true, data: undefined });
  });
});

describe("소유자 고정", () => {
  const repo = (id: string | null) => jobRepo({} as never, () => { throw new Error("must not reach admin"); }, id);
  it("다른 owner 나 게스트의 쓰기는 admin 을 만들기 전에 거부된다", async () => {
    expect(await repo("o").start("x", "j")).toEqual({ ok: false, error: "owner_mismatch" });
    expect(await repo("o").finish("x", "j", "done")).toEqual({ ok: false, error: "owner_mismatch" });
    expect(await repo(null).addItems("j", [{ slot: 1, verdict: "pass", attempt: 1 }])).toEqual({ ok: false, error: "owner_mismatch" });
    expect(await repo("o").admit({ owner: "x" } as never)).toMatchObject({ ok: false, code: "invalid_input" });
  });
});

describe("접수 앞 끊긴 작업 정리 (32b)", () => {
  const input = { owner: "o", kind: "variant", idempotencyKey: "k", genModel: "g", judgeModel: "j", promptVersion: "v", estimatedUsd: 0.01, maxUsd: 0.02 } as never;
  const fakeAdmin = (calls: string[], reapFails = false) =>
    ({
      schema: () => ({
        rpc: async (name: string) => {
          calls.push(name);
          if (name === "reap_stale_jobs" && reapFails) throw new Error("boom");
          return { data: name === "admit_job" ? { job_id: "j1", status: "queued" } : 1, error: null };
        },
      }),
    }) as never;

  it("admit_job 앞에서 reap_stale_jobs 를 세션 소유자로 부른다", async () => {
    const calls: string[] = [];
    const res = await jobRepo({} as never, () => fakeAdmin(calls), "o").admit(input);
    expect(calls).toEqual(["reap_stale_jobs", "admit_job"]);
    expect(res.ok).toBe(true);
  });

  it("정리가 던져도 접수는 계속된다. 소유자가 다르면 정리하지 않는다", async () => {
    const calls: string[] = [];
    expect((await jobRepo({} as never, () => fakeAdmin(calls, true), "o").admit(input)).ok).toBe(true);
    expect(calls).toEqual(["reap_stale_jobs", "admit_job"]);
    const other: string[] = [];
    await jobRepo({} as never, () => fakeAdmin(other), "x").admit(input);
    expect(other).not.toContain("reap_stale_jobs"); // 소유자 불일치는 접수 자체가 거부된다
  });
});
