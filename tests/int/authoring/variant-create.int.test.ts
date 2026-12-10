/**
 * 변형 만들기 전체 경로 통합 테스트 (로컬 Supabase 전용): makeVariantDeps(실제 어댑터·admit_job) → createVariants.
 * 모델은 호출 횟수만 세는 가짜. 한도·멈춤 스위치·멱등·게스트·단가 모름에서 모델이 0회 불리는지 확인한다.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createVariants } from "@/contexts/authoring/application/create-variants";
import type { GenerationPort, JudgePort } from "@/contexts/authoring/application/ports";
import { makeVariantDeps } from "@/contexts/authoring/infrastructure/make-deps";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "./_psql";

const admin = serviceDb();
const cleanups: (() => Promise<void>)[] = [];
let calls = 0;
const generation: GenerationPort = { generateVariants: async () => { calls++; return { ok: false, error: "fake" }; } };
const judge: JudgePort = { judge: async () => { calls++; return { ok: false, error: "fake" }; } };

let u: Awaited<ReturnType<typeof userDb>>;
let user: { id: string; email: string; displayName: null; isAdmin: false; aiLimit: null };
let qid: string;

beforeAll(async () => {
  const stamp = Date.now();
  const email = `variant-create-${stamp}@example.test`;
  u = await userDb(email);
  user = { id: u.id, email, displayName: null, isAdmin: false, aiLimit: null };
  const pub = await tempSubject("public");
  cleanups.push(pub.cleanup);
  const set = await admin.schema("catalog").from("question_sets").insert({ subject_id: pub.id, title: "t" }).select("id").single();
  if (set.error) throw set.error;
  const q = await admin.schema("catalog").from("questions").insert({ set_id: set.data.id, subject_id: pub.id, ord: 1, prompt: "원 문항", choice_count: 4, correct_choice: 1 }).select("id").single();
  if (q.error) throw q.error;
  qid = q.data.id;
  await admin.schema("catalog").from("choices").insert(["가", "나", "다", "라"].map((text, i) => ({ question_id: qid, ord: i + 1, text })));
});

afterEach(() => {
  calls = 0;
  sql(`delete from authoring.jobs where owner_id = '${user.id}'`);
  // 이 파일의 테스트가 바꾸는 키만 기본값으로 되돌린다(단일 행). 다른 키는 건드리지 않는다
  sql(`update authoring.settings set global_month_cap_usd = 15, user_month_cap_usd = 3, daily_variant_cap = 20, stop_switch = false where singleton`);
});
afterAll(async () => {
  for (const c of cleanups.reverse()) await c();
});

const deps = async (who: typeof user | null = user) => {
  const r = await makeVariantDeps(u.db, who, { admin: () => admin, generation, judge, models: { generate: "gpt-6.1-terra", judge: "gpt-6.1-terra" } });
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const input = (requestId: string) => ({ requestId, items: [{ questionId: qid, count: 1 }] });
const jobCount = () => sql(`select count(*) from authoring.jobs where owner_id = '${user.id}'`).rows[0];

describe("변형 만들기 경로 (실제 DB, 가짜 모델)", () => {
  it("멈춤 스위치가 켜지면 breaker 로 거부하고 모델·작업 0", async () => {
    sql(`update authoring.settings set stop_switch = true`);
    const r = await createVariants(await deps(), input("stop"));
    expect(r).toMatchObject({ ok: false, code: "breaker" });
    expect(calls).toBe(0);
    expect(jobCount()).toBe("0");
  });

  it("월 상한·일일 상한을 넘으면 거부하고 모델 0", async () => {
    sql(`update authoring.settings set user_month_cap_usd = 0`);
    expect(await createVariants(await deps(), input("cap1"))).toMatchObject({ ok: false, code: "user_cap" });
    sql(`update authoring.settings set user_month_cap_usd = 3, global_month_cap_usd = 0`);
    expect(await createVariants(await deps(), input("cap2"))).toMatchObject({ ok: false, code: "global_cap" });
    sql(`update authoring.settings set global_month_cap_usd = 15, daily_variant_cap = 0`);
    expect(await createVariants(await deps(), input("cap3"))).toMatchObject({ ok: false, code: "daily_cap" });
    expect(calls).toBe(0);
    expect(jobCount()).toBe("0");
  });

  it("단가를 모르는 모델이면 deps 를 만들지 못하고 작업 0", async () => {
    const r = await makeVariantDeps(u.db, user, { admin: () => admin, generation, judge, models: { generate: "unknown-x", judge: "unknown-x" } });
    expect(r.ok).toBe(false);
    expect(jobCount()).toBe("0");
  });

  it("게스트는 접수 전에 거부되고 service_role 을 만들지 않는다", async () => {
    const r = await makeVariantDeps(u.db, null, { admin: () => { throw new Error("admin 을 만들면 안 된다"); }, generation, judge, models: { generate: "gpt-6.1-terra", judge: "gpt-6.1-terra" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await createVariants(r.data, input("guest"))).toMatchObject({ ok: false, code: "guest" });
    expect(calls).toBe(0);
  });

  it("읽을 수 없는 문항 id 는 접수 전에 거부된다(작업 0, 모델 0)", async () => {
    const other = "99999999-9999-4999-8999-999999999999";
    const r = await createVariants(await deps(), { requestId: "unreadable", items: [{ questionId: other, count: 1 }] });
    expect(r.ok).toBe(false);
    expect(calls).toBe(0);
    expect(jobCount()).toBe("0");
  });

  it("같은 requestId 재전송은 작업을 늘리지 않는다 (모델 실패로 끝난 같은 작업을 다시 쓴다)", async () => {
    await createVariants(await deps(), input("same"));
    const first = calls;
    expect(jobCount()).toBe("1");
    const again = await createVariants(await deps(), input("same"));
    expect(again.ok).toBe(true);
    expect(jobCount()).toBe("1");
    // 두 번째는 모델을 부르지 않는다
    expect(calls).toBe(first);
    expect(again.ok && again.data.reused).toBe(true);
  });
});
