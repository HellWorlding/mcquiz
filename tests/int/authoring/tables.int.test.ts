/**
 * authoring 표(settings·jobs·job_items·cost_ledger)의 RLS·제약. 사용자 생성 5/40.
 * authoring 스키마는 아직 PostgREST 에 노출되지 않았다(조각 7) — 그래서 psql 로 직접 붙어
 * `set role authenticated` + request.jwt.claims 로 사용자 세션을 흉내 낸다(RLS 는 auth.uid() 를 이 설정에서 읽는다).
 * TODO: 조각 7 에서 authoring 을 PostgREST 에 노출한 뒤 supabase-js 방식으로 바꾼다.
 * 거부는 두 가지로 나타난다: 권한 없음 = 42501(쓰기 권한을 걷어 낸 표), 0행 = RLS 가 걸러 낸 경우(update/select).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { userDb } from "../helpers";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

type DbTarget = { host: string; port: string; user: string; password: string; db: string };

/**
 * 쓰기 SQL 이 운영 DB 로 가지 않도록 URL 을 파싱해 로컬 호스트만 허용하고, 원본 문자열은 psql 에 넘기지 않는다.
 * 쿼리(?hostaddr=…)·프래그먼트(#…) 가 있으면 거부하고, 나머지는 -h/-p/-U/-d 와 PGPASSWORD 로 분해해 호출한다(libpq 가 URL 옵션을 볼 일이 없다).
 */
function parseLocalDb(url: string): DbTarget {
  const u = new URL(url); // 해석 불가면 throw
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error(`통합 테스트는 로컬 DB 에서만 돈다 (host=${host})`);
  if (u.search !== "" || u.hash !== "") throw new Error("통합 테스트 DB URL 에 쿼리·프래그먼트를 둘 수 없다");
  const user = decodeURIComponent(u.username);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ""));
  // -d 는 "host=… dbname=…" 나 URL 꼴이면 연결 문자열로 재해석된다 — 영숫자·밑줄만 허용해 막는다
  const ident = /^[A-Za-z0-9_]{1,63}$/;
  if (!ident.test(user) || !ident.test(db)) throw new Error("통합 테스트 DB 사용자·DB 이름은 영숫자·밑줄만 허용한다");
  const port = u.port || "5432";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("통합 테스트 DB 포트가 올바르지 않다");
  return { host, port, user, password: decodeURIComponent(u.password), db };
}
const target = parseLocalDb(DB_URL);

type Out = { ok: boolean; rows: string[]; code: string | null };

/** SQL 을 service_role(기본 postgres) 또는 사용자 세션(uid) 권한으로 실행한다. 행은 `|` 로 이어 한 줄씩 */
function sql(query: string, as?: string, role: "authenticated" | "anon" | "service_role" = "authenticated"): Out {
  const pre = as ? `set role ${role}; select set_config('request.jwt.claims', '{"sub":"${as}","role":"${role}"}', false);\n` : "";
  const r = spawnSync("psql", ["--no-psqlrc", "-h", target.host, "-p", target.port, "-U", target.user, "-d", target.db, "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", pre + query], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", PGPASSWORD: target.password, NODE_ENV: "test" } });
  const code = /ERROR:\s+(\w{5}):/.exec(r.stderr)?.[1] ?? null;
  // set_config 의 결과 한 줄을 버린다
  const lines = r.stdout.split("\n").filter(Boolean).slice(as ? 1 : 0);
  return { ok: r.status === 0, rows: lines, code };
}

let owner: string, other: string, admin: string;
let jobId: string;
const tag = `t${Date.now()}`;

beforeAll(async () => {
  owner = (await userDb(`authoring-owner@test.local`)).id;
  other = (await userDb(`authoring-other@test.local`)).id;
  admin = (await userDb(`authoring-admin@test.local`, undefined, { admin: true })).id;
  const r = sql(
    `insert into authoring.jobs (owner_id, kind, idempotency_key, gen_model, judge_model, prompt_version) values ('${owner}', 'variant', '${tag}', 'g', 'j', 'v1') returning id`,
  );
  expect(r.ok).toBe(true);
  jobId = r.rows[0];
  expect(sql(`insert into authoring.job_items (job_id, slot) values ('${jobId}', 1)`).ok).toBe(true);
  expect(sql(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd) values ('${jobId}', '${owner}', 'gen', 1, 1, 'reserved', 0.01)`).ok).toBe(true);
});

afterAll(() => {
  sql(`delete from authoring.jobs where id = '${jobId}'`);
});

describe("DB URL 가드", () => {
  it("쿼리·프래그먼트 우회와 원격 호스트는 거부한다", () => {
    expect(() => parseLocalDb("postgresql://postgres:x@127.0.0.1:54322/postgres?hostaddr=10.0.0.5")).toThrow();
    expect(() => parseLocalDb("postgresql://postgres:x@127.0.0.1:54322/postgres#?hostaddr=10.0.0.5")).toThrow();
    expect(() => parseLocalDb("postgresql://postgres:x@localhost:54322/postgres?host=prod.example.com")).toThrow();
    expect(() => parseLocalDb("postgresql://postgres:x@db.example.com:5432/postgres")).toThrow();
  });
  it("DB 이름·사용자 이름에 연결 문자열을 숨기면 거부한다", () => {
    expect(() => parseLocalDb("postgresql://postgres:x@127.0.0.1:54322/host%3Dprod.example.com%20dbname%3Dpostgres")).toThrow();
    expect(() => parseLocalDb("postgresql://user%3Dx:x@127.0.0.1:54322/postgres")).toThrow();
  });
  it("정상 로컬 URL 은 분해된다", () => {
    expect(parseLocalDb("postgresql://postgres:pw@127.0.0.1:54322/postgres")).toEqual({ host: "127.0.0.1", port: "54322", user: "postgres", password: "pw", db: "postgres" });
    expect(parseLocalDb("postgresql://u:p@[::1]:5432/d").host).toBe("::1");
  });
});

describe("(a) 읽기: jobs·job_items 는 소유자만, 원장은 소유자와 관리자", () => {
  for (const t of ["jobs", "job_items", "cost_ledger"]) {
    it(`${t}: 소유자 1행, 타인 0행, 관리자 ${t === "cost_ledger" ? 1 : 0}행`, () => {
      const q = `select count(*) from authoring.${t} where ${t === "jobs" ? "id" : "job_id"} = '${jobId}'`;
      expect(sql(q, owner).rows[0]).toBe("1");
      expect(sql(q, other).rows[0]).toBe("0");
      expect(sql(q, admin).rows[0]).toBe(t === "cost_ledger" ? "1" : "0");
    });
  }
});

describe("(b) 쓰기는 사용자 세션에서 거부", () => {
  it("jobs insert/update/delete = 42501", () => {
    const ins = sql(`insert into authoring.jobs (owner_id, kind, idempotency_key, gen_model, judge_model, prompt_version) values ('${owner}', 'variant', 'x${tag}', 'g', 'j', 'v')`, owner);
    expect(ins.code).toBe("42501");
    expect(sql(`update authoring.jobs set status = 'done' where id = '${jobId}'`, owner).code).toBe("42501");
    expect(sql(`delete from authoring.jobs where id = '${jobId}'`, owner).code).toBe("42501");
  });
  it("job_items insert = 42501", () => {
    expect(sql(`insert into authoring.job_items (job_id, slot) values ('${jobId}', 2)`, owner).code).toBe("42501");
  });
  it("cost_ledger insert/update/delete = 42501 (소유자도)", () => {
    expect(sql(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd) values ('${jobId}', '${owner}', 'gen', 1, 2, 'final', 0)`, owner).code).toBe("42501");
    expect(sql(`update authoring.cost_ledger set amount_usd = 0 where job_id = '${jobId}'`, owner).code).toBe("42501");
    expect(sql(`delete from authoring.cost_ledger where job_id = '${jobId}'`, owner).code).toBe("42501");
    expect(sql(`select amount_usd from authoring.cost_ledger where job_id = '${jobId}'`).rows).toEqual(["0.010000"]);
  });
  it("settings: 비관리자 update 는 오류 없이 0행(RLS), insert/delete = 42501", () => {
    const upd = sql(`with u as (update authoring.settings set daily_variant_cap = 999 returning 1) select count(*) from u`, owner);
    expect(upd.ok).toBe(true);
    expect(upd.rows[0]).toBe("0");
    expect(sql(`insert into authoring.settings (singleton) values (true)`, owner).code).toBe("42501");
    expect(sql(`delete from authoring.settings`, owner).code).toBe("42501");
  });
});

describe("(c) settings: 관리자만", () => {
  it("관리자는 읽고 고친다, 비관리자는 0행", () => {
    expect(sql(`select count(*) from authoring.settings`, owner).rows[0]).toBe("0");
    expect(sql(`select count(*) from authoring.settings`, admin).rows[0]).toBe("1");
    const upd = sql(`with u as (update authoring.settings set daily_upload_cap = 4, updated_by = '${admin}' returning 1) select count(*) from u`, admin);
    expect(upd.rows[0]).toBe("1");
    sql(`update authoring.settings set daily_upload_cap = 3, updated_by = null`);
  });
});

describe("(d) unique 위반 23505", () => {
  it("(job_id, slot)", () => {
    expect(sql(`insert into authoring.job_items (job_id, slot) values ('${jobId}', 1)`).code).toBe("23505");
  });
  it("(job_id, step, attempt, seq)", () => {
    expect(sql(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd) values ('${jobId}', '${owner}', 'gen', 1, 1, 'final', 0)`).code).toBe("23505");
  });
  it("(owner_id, idempotency_key)", () => {
    expect(sql(`insert into authoring.jobs (owner_id, kind, idempotency_key, gen_model, judge_model, prompt_version) values ('${owner}', 'upload', '${tag}', 'g', 'j', 'v')`).code).toBe("23505");
  });
});

describe("(e) settings 단일 행", () => {
  it("기본값 행이 1개, 둘째 행은 막힌다", () => {
    const r = sql(`select count(*), min(global_month_cap_usd), min(user_month_cap_usd), min(admin_month_cap_usd), min(daily_variant_cap), min(daily_upload_cap), bool_or(stop_switch), min(step_budget_sec) from authoring.settings`);
    expect(r.rows[0]).toBe("1|15.000000|3.000000|30.000000|20|3|f|60");
    expect(sql(`insert into authoring.settings (singleton) values (true)`).code).toBe("23505");
    expect(sql(`insert into authoring.settings (singleton) values (false)`).code).toBe("23514");
  });
});

describe("(f) 원장은 작업 삭제와 함께 지워진다", () => {
  it("service role 로 job 을 지우면 items·원장도 사라진다", () => {
    const k = `del${tag}`;
    const r = sql(`insert into authoring.jobs (owner_id, kind, idempotency_key, gen_model, judge_model, prompt_version) values ('${owner}', 'upload', '${k}', 'g', 'j', 'v') returning id`);
    const id = r.rows[0];
    expect(sql(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd) values ('${id}', '${owner}', 'gen', 1, 1, 'final', 0.02)`).ok).toBe(true);
    expect(sql(`delete from authoring.jobs where id = '${id}'`).ok).toBe(true);
    expect(sql(`select count(*) from authoring.cost_ledger where job_id = '${id}'`).rows[0]).toBe("0");
  });
});

describe("(g) anon 과 service_role", () => {
  it("anon: 모든 표 42501", () => {
    for (const t of ["settings", "jobs", "job_items", "cost_ledger"]) {
      expect(sql(`select count(*) from authoring.${t}`, owner, "anon").code).toBe("42501");
    }
  });
  it("service_role: 전부 읽고 쓴다(RLS 우회)", () => {
    for (const t of ["settings", "jobs", "job_items", "cost_ledger"]) {
      expect(sql(`select count(*) from authoring.${t}`, owner, "service_role").ok).toBe(true);
    }
    const r = sql(`with u as (update authoring.settings set daily_upload_cap = 3 returning 1) select count(*) from u`, owner, "service_role");
    expect(r.rows[0]).toBe("1");
  });
  it("service_role 도 원장을 고치거나 지울 수 없다(42501)", () => {
    expect(sql(`update authoring.cost_ledger set amount_usd = 0`, owner, "service_role").code).toBe("42501");
    expect(sql(`delete from authoring.cost_ledger`, owner, "service_role").code).toBe("42501");
  });
  it("음수 금액·한도는 23514", () => {
    expect(sql(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd) values ('${jobId}', '${owner}', 'gen', 9, 9, 'final', -1)`).code).toBe("23514");
    expect(sql(`update authoring.settings set daily_upload_cap = -1`).code).toBe("23514");
  });
});
