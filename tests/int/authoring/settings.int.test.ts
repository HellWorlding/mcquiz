/**
 * 한도 설정 저장소(settingsRepo) 통합 테스트 (조각 25, 로컬 Supabase 전용).
 * 관리자 세션 읽기·쓰기, 비관리자 0행·쓰기 거부, 스위치를 켜면 admit_job 이 breaker 로 거부(UG22), 월 합계가 1000행을 넘어도 끝까지 더함.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobRepo } from "@/contexts/authoring/infrastructure/supabase/job.repo";
import { settingsRepo } from "@/contexts/authoring/infrastructure/supabase/settings.repo";
import { serviceDb, userDb } from "../helpers";

const stamp = `${Date.now()}`;
const svc = serviceDb();
let adminU: Awaited<ReturnType<typeof userDb>>;
let memberU: Awaited<ReturnType<typeof userDb>>;

const RESET = { global_month_cap_usd: 15, user_month_cap_usd: 3, admin_month_cap_usd: 30, daily_variant_cap: 20, daily_upload_cap: 3, stop_switch: false };
const patch = { globalMonthCapUsd: 15, userMonthCapUsd: 3, adminMonthCapUsd: 30, dailyVariantCap: 20, dailyUploadCap: 3, stopSwitch: false };

beforeAll(async () => {
  adminU = await userDb(`limits-admin-${stamp}@test.local`, undefined, { admin: true });
  memberU = await userDb(`limits-member-${stamp}@test.local`);
});
afterAll(async () => {
  await svc.schema("authoring").from("settings").update(RESET).eq("singleton", true);
  await svc.schema("authoring").from("jobs").delete().in("owner_id", [adminU.id, memberU.id]);
});

describe("settingsRepo", () => {
  it("관리자: 읽고, 고치고, 다시 읽으면 반영된다", async () => {
    const repo = settingsRepo(adminU.db);
    const r = await repo.read();
    expect(r.ok).toBe(true);
    const w = await repo.update(adminU.id, { ...patch, userMonthCapUsd: 4.5, dailyUploadCap: 7 });
    expect(w).toMatchObject({ ok: true, data: { userMonthCapUsd: 4.5, dailyUploadCap: 7, stopSwitch: false } });
    const { data } = await svc.schema("authoring").from("settings").select("user_month_cap_usd, updated_by").eq("singleton", true).single();
    expect(Number(data?.user_month_cap_usd)).toBe(4.5);
    expect(data?.updated_by).toBe(adminU.id);
    await repo.update(adminU.id, patch);
  });

  it("비관리자: 읽기는 0행(err), 쓰기는 거부되고 값이 바뀌지 않는다", async () => {
    const repo = settingsRepo(memberU.db);
    expect((await repo.read()).ok).toBe(false);
    expect((await repo.update(memberU.id, { ...patch, stopSwitch: true })).ok).toBe(false);
    const { data } = await svc.schema("authoring").from("settings").select("stop_switch").eq("singleton", true).single();
    expect(data?.stop_switch).toBe(false);
  });

  it("관리자가 스위치를 켜면 새 접수는 breaker 로 거부되고, 끄면 다시 받는다 (UG22)", async () => {
    const repo = settingsRepo(adminU.db);
    const jobs = jobRepo(memberU.db, () => svc, memberU.id);
    const input = (key: string) => ({ owner: memberU.id, kind: "variant" as const, idempotencyKey: key, params: {}, genModel: "g", judgeModel: "j", promptVersion: "v", estimatedUsd: 0.01, maxUsd: 0.02 });

    expect((await repo.update(adminU.id, { ...patch, stopSwitch: true })).ok).toBe(true);
    const blocked = await jobs.admit(input(`sw1-${stamp}`));
    expect(blocked).toMatchObject({ ok: false, code: "breaker" });

    expect((await repo.update(adminU.id, patch)).ok).toBe(true);
    const allowed = await jobs.admit(input(`sw2-${stamp}`));
    expect(allowed.ok).toBe(true);
  });

  it("월 사용 금액: 확정 원장이 1000행을 넘어도 전부 더한다", async () => {
    const { data: job, error } = await svc.schema("authoring").from("jobs").insert({
      owner_id: adminU.id, kind: "variant", status: "done", idempotency_key: `sum-${stamp}`, params: {}, gen_model: "g", judge_model: "j", prompt_version: "v", estimated_usd: 0, reserved_usd: 0,
    }).select("id").single();
    expect(error).toBeNull();
    const before = await settingsRepo(adminU.db).monthUsage(new Date(Date.UTC(2000, 0, 1)));
    const base = before.ok ? before.data.totalUsd : 0;
    const rows = Array.from({ length: 1100 }, (_, i) => ({ job_id: job!.id, owner_id: adminU.id, step: "generate", attempt: 1, seq: i + 1, state: "final", amount_usd: 0.001 }));
    expect((await svc.schema("authoring").from("cost_ledger").insert(rows)).error).toBeNull();
    const after = await settingsRepo(adminU.db).monthUsage(new Date(Date.UTC(2000, 0, 1)));
    expect(after.ok && Math.round((after.data.totalUsd - base) * 1000) / 1000).toBe(1.1);
  });
});
