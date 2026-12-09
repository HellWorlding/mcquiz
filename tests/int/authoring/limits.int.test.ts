/**
 * 작업 접수·시작·비용 기록·마감 함수(authoring.admit_job 등). 사용자 생성 6/40.
 * 판단 순서·경계는 domain/limits.ts(decideAdmission)와 같다. 사유 코드는 예외 메시지(P0001)로 나온다.
 * 사용자 세션 흉내는 _psql.ts (조각 7 에서 PostgREST 노출 뒤 바꾼다).
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userDb } from "../helpers";
import { sql, sqlAsync } from "./_psql";

let u1: string, u2: string, admin: string;
const ids = () => `'${u1}','${u2}','${admin}'`;

beforeAll(async () => {
  u1 = (await userDb("authoring-limit-1@test.local")).id;
  u2 = (await userDb("authoring-limit-2@test.local")).id;
  admin = (await userDb("authoring-limit-admin@test.local", undefined, { admin: true })).id;
});

afterEach(() => {
  sql(`delete from authoring.jobs where owner_id in (${ids()})`);
  sql(`update authoring.settings set global_month_cap_usd = 15, user_month_cap_usd = 3, admin_month_cap_usd = 30, daily_variant_cap = 20, daily_upload_cap = 3, stop_switch = false`);
});

const admitSql = (uid: string, key: string, max: number | string = 1, kind = "variant") =>
  `select authoring.admit_job('${uid}', '${kind}', '${key}', '{"a":1}', 'g', 'j', 'v1', 0.5, ${max})`;
const admit = (uid: string, key: string, max: number | string = 1, kind = "variant") => sql(admitSql(uid, key, max, kind), uid, "service_role");
const jobOf = (r: { rows: string[] }) => JSON.parse(r.rows[0]) as { job_id: string; status: string; reused: boolean };
/** 작업 하나를 비용 final amount 와 함께 끝낸다 */
function spend(uid: string, jobId: string, usd: number) {
  expect(sql(`select authoring.record_cost('${uid}', '${jobId}', 'gen', 1, 1, 'g', ${Math.round(usd * 1e6)}, 0, 1, 0)`, uid, "service_role").ok).toBe(true);
  expect(sql(`select authoring.finish_job('${uid}', '${jobId}', 'done')`, uid, "service_role").ok).toBe(true);
}
const count = (t: string, uid = u1) => sql(`select count(*) from authoring.${t} where owner_id = '${uid}'`).rows[0];

describe("admit_job", () => {
  it("(a) 접수 성공: jobs 1행·원장 reserved 1행", () => {
    const r = admit(u1, "a1", 1.25);
    expect(r.ok).toBe(true);
    expect(jobOf(r)).toMatchObject({ status: "queued", reused: false });
    expect(sql(`select status, reserved_usd, estimated_usd from authoring.jobs where owner_id = '${u1}'`).rows).toEqual(["queued|1.250000|0.500000"]);
    expect(sql(`select step, attempt, seq, state, amount_usd, model from authoring.cost_ledger where owner_id = '${u1}'`).rows).toEqual(["admission|1|0|reserved|1.250000|g"]);
  });

  it("(b) 같은 멱등키 재호출: 같은 job_id, reused true, 행 수 그대로 (UG33)", () => {
    const first = jobOf(admit(u1, "b1"));
    const again = jobOf(admit(u1, "b1"));
    expect(again).toEqual({ job_id: first.job_id, status: "queued", reused: true });
    expect(count("jobs")).toBe("1");
    expect(count("cost_ledger")).toBe("1");
    // 다른 사용자의 같은 키는 별개
    expect(jobOf(admit(u2, "b1")).reused).toBe(false);
  });

  it("(c) 첫 작업이 queued 면 두 번째는 concurrent", () => {
    expect(admit(u1, "c1").ok).toBe(true);
    const r = admit(u1, "c2");
    expect(r.code).toBe("P0001");
    expect(r.message).toBe("concurrent");
  });

  it("(d) 끝난 뒤 daily cap 을 1 로 낮추면 daily_cap, 다른 kind 는 통과", () => {
    const j = jobOf(admit(u1, "d1"));
    expect(sql(`select authoring.finish_job('${u1}', '${j.job_id}', 'done')`, u1, "service_role").ok).toBe(true);
    sql(`update authoring.settings set daily_variant_cap = 1`);
    expect(admit(u1, "d2").message).toBe("daily_cap");
    expect(admit(u1, "d3", 1, "upload").ok).toBe(true);
  });

  it("(e) user cap 경계: 합 = cap 허용, +0.000001 거부", () => {
    const j = jobOf(admit(u1, "e1", 1));
    spend(u1, j.job_id, 2.5);
    expect(sql(`select final_usd, reserved_usd from authoring.jobs where id = '${j.job_id}'`).rows).toEqual(["2.500000|0.000000"]);
    expect(admit(u1, "e2", 0.500001).message).toBe("user_cap");
    expect(admit(u1, "e3", 0.5).ok).toBe(true);
  });

  it("(e3) 합산 뒤 한 번만 소수 6자리 반올림: 3.0000004 허용, 3.000001 거부 (domain 과 같다)", () => {
    expect(admit(u1, "e6", 3.000001).message).toBe("user_cap");
    expect(admit(u1, "e7", "3.0000004").ok).toBe(true);
  });

  it("(e2) 관리자는 admin cap 을 쓴다", () => {
    expect(admit(u1, "e4", 3.000001).code).toBe("P0001");
    expect(admit(admin, "e5", 3.000001).ok).toBe(true);
  });

  it("(f) stop_switch 면 breaker (재호출 reuse 는 그대로 허용)", () => {
    const j = jobOf(admit(u1, "f0"));
    sql(`update authoring.settings set stop_switch = true`);
    expect(admit(u2, "f1").message).toBe("breaker");
    expect(jobOf(admit(u1, "f0")).job_id).toBe(j.job_id);
  });

  it("(g) global cap: 전체 합 + 요청이 넘으면 거부, 경계는 허용", () => {
    sql(`update authoring.settings set global_month_cap_usd = 0.5`);
    expect(admit(u1, "g1", 0.600000).message).toBe("global_cap");
    expect(admit(u1, "g2", 0.2).ok).toBe(true);
  });

  it("(g2) 설정값이 NaN 이면 invalid_settings (check 를 잠시 풀어 확인)", () => {
    sql(`alter table authoring.settings drop constraint settings_caps_not_nan`);
    try {
      sql(`update authoring.settings set user_month_cap_usd = 'NaN'`);
      expect(admit(u1, "g3", 1).message).toBe("invalid_settings");
    } finally {
      sql(`update authoring.settings set user_month_cap_usd = 3`);
      sql(`alter table authoring.settings add constraint settings_caps_not_nan check (global_month_cap_usd <> 'NaN'::numeric and user_month_cap_usd <> 'NaN'::numeric and admin_month_cap_usd <> 'NaN'::numeric)`);
    }
    expect(sql(`update authoring.settings set admin_month_cap_usd = 'NaN'`).code).toBe("23514");
  });

  it("(j) anon 은 42501, 입력 검증", () => {
    // 사용자·anon 이 직접 부를 수 없다: service_role 만 execute
    expect(sql(admitSql(u1, "j1"), u1, "authenticated").code).toBe("42501");
    expect(sql(admitSql(u1, "j1"), u1, "anon").code).toBe("42501");
    expect(sql(`select authoring.record_cost('${u1}', gen_random_uuid(), 'gen', 1, 1, 'g', 1, 1, 1, 1)`, u1, "authenticated").code).toBe("42501");
    expect(sql(`select authoring.finish_job('${u1}', gen_random_uuid(), 'done')`, u1, "authenticated").code).toBe("42501");
    expect(sql(`select authoring.start_job('${u1}', gen_random_uuid())`, u1, "authenticated").code).toBe("42501");
    expect(sql(admitSql("null", "j1").replace("'null'", "null"), u1, "service_role").code).toBe("22023"); // owner_required
    expect(admit(u1, "j5", 0.0009).message).toBe("invalid_input"); // variant 최소 예약 0.001
    expect(admit(u1, "j6", 0.009, "upload").message).toBe("invalid_input"); // upload 최소 0.01
    expect(admit(u1, "j2", -1).code).toBe("P0001");
    expect(admit(u1, "j3", "'NaN'::numeric").code).toBe("P0001");
    expect(admit(u1, "", 1).code).toBe("P0001");
    expect(admit(u1, "x".repeat(129), 1).code).toBe("P0001");
    expect(admit(u1, "j4", 1, "bogus").code).toBe("P0001");
    expect(count("jobs")).toBe("0");
  });

  it("(k) 동시 접수 5건(한 사용자, 다른 멱등키): 1건 성공·4건 concurrent", async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => sqlAsync(admitSql(u1, `k${i}`), u1)));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => r.message === "concurrent")).toHaveLength(4);
    expect(count("jobs")).toBe("1");
  });
});

describe("사유 코드(예외 메시지)", () => {
  const reason = (uid: string, key: string, max: number | string = 1) => admit(uid, key, max).message;
  it("순서: breaker > concurrent > daily_cap > user_cap > global_cap", () => {
    admit(u1, "r0", 1); // queued 작업 1개
    sql(`update authoring.settings set daily_variant_cap = 0, global_month_cap_usd = 0, stop_switch = true`);
    expect(reason(u1, "r1", 99)).toBe("breaker");
    sql(`update authoring.settings set stop_switch = false`);
    expect(reason(u1, "r1", 99)).toBe("concurrent");
    expect(sql(`select authoring.finish_job('${u1}', id, 'done') from authoring.jobs where owner_id = '${u1}'`, u1, "service_role").ok).toBe(true);
    expect(reason(u1, "r1", 99)).toBe("daily_cap");
    sql(`update authoring.settings set daily_variant_cap = 20`);
    expect(reason(u1, "r1", 99)).toBe("user_cap");
    expect(reason(u1, "r1", 1)).toBe("global_cap");
  });
});

describe("record_cost·finish_job·start_job", () => {
  it("(h) record_cost 멱등: 같은 step/attempt/seq 두 번 → 1행, 같은 금액", () => {
    const j = jobOf(admit(u1, "h1"));
    const q = `select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 1, 'g', 1000, 2000, 3, 15)`;
    expect(sql(q, u1, "service_role").rows[0]).toBe("0.033000");
    expect(sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 1, 'g', 9, 9, 99, 99)`, u1, "service_role").rows[0]).toBe("0.033000");
    expect(sql(`select count(*) from authoring.cost_ledger where job_id = '${j.job_id}' and state = 'final'`).rows[0]).toBe("1");
    expect(sql(`select unit_input_usd_per_1m, unit_output_usd_per_1m, input_tokens from authoring.cost_ledger where job_id = '${j.job_id}' and state = 'final'`).rows).toEqual(["3.000000|15.000000|1000"]);
  });

  it("(h2) 타인 작업은 record_cost·finish_job·start_job 모두 42501(service_role 이 p_owner 로 타인을 넘겨도)", () => {
    const j = jobOf(admit(u1, "h2"));
    expect(sql(`select authoring.record_cost('${u2}', '${j.job_id}', 'gen', 1, 1, 'g', 1, 1, 1, 1)`, u2, "service_role").code).toBe("42501");
    expect(sql(`select authoring.finish_job('${u2}', '${j.job_id}', 'done')`, u2, "service_role").code).toBe("42501");
    expect(sql(`select authoring.start_job('${u2}', '${j.job_id}')`, u2, "service_role").code).toBe("42501");
    expect(sql(`select count(*) from authoring.cost_ledger where job_id = '${j.job_id}' and state = 'final'`).rows[0]).toBe("0");
  });

  it("(h3) 마감 뒤 새 비용은 job_finished, 같은 키 재시도는 기존 금액", () => {
    const j = jobOf(admit(u1, "h3"));
    sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 1, 'g', 1000, 2000, 3, 15)`, u1, "service_role");
    expect(sql(`select authoring.finish_job('${u1}', '${j.job_id}', 'done')`, u1, "service_role").ok).toBe(true);
    expect(sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 2, 'g', 1000, 2000, 3, 15)`, u1, "service_role").message).toBe("job_finished");
    expect(sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 1, 'g', 9, 9, 99, 99)`, u1, "service_role").rows[0]).toBe("0.033000");
    expect(sql(`select final_usd from authoring.jobs where id = '${j.job_id}'`).rows[0]).toBe("0.033000");
    expect(sql(`select count(*) from authoring.cost_ledger where job_id = '${j.job_id}' and state = 'final'`).rows[0]).toBe("1");
  });

  it("(i) finish 뒤 reserved_usd 0, final_usd = final 합, 예약 행은 남는다, 시각 기록", () => {
    const j = jobOf(admit(u1, "i1", 2));
    expect(sql(`select authoring.start_job('${u1}', '${j.job_id}')`, u1, "service_role").ok).toBe(true);
    expect(sql(`select status, started_at is not null from authoring.jobs where id = '${j.job_id}'`).rows).toEqual(["running|t"]);
    sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'gen', 1, 1, 'g', 1000000, 0, 1, 0)`, u1, "service_role");
    sql(`select authoring.record_cost('${u1}', '${j.job_id}', 'judge', 1, 1, 'g', 0, 500000, 0, 1)`, u1, "service_role");
    expect(sql(`select authoring.finish_job('${u1}', '${j.job_id}', 'failed', 'boom')`, u1, "service_role").ok).toBe(true);
    expect(sql(`select status, error_code, final_usd, reserved_usd, finished_at is not null from authoring.jobs where id = '${j.job_id}'`).rows).toEqual(["failed|boom|1.500000|0.000000|t"]);
    expect(sql(`select count(*) from authoring.cost_ledger where job_id = '${j.job_id}' and state = 'reserved'`).rows[0]).toBe("1");
    // 다시 마감해도 바뀌지 않는다, 잘못된 상태는 거부
    sql(`select authoring.finish_job('${u1}', '${j.job_id}', 'done')`, u1, "service_role");
    expect(sql(`select status from authoring.jobs where id = '${j.job_id}'`).rows[0]).toBe("failed");
    expect(sql(`select authoring.finish_job('${u1}', '${j.job_id}', 'queued')`, u1, "service_role").code).toBe("P0001");
  });
});

