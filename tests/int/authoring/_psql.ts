/** authoring 통합 테스트 공용: psql 분해 호출(로컬 DB 만 허용)로 사용자 세션을 흉내 낸다. 조각 7 에서 authoring 을 노출하면 supabase-js 로 바꾼다 */
import { execFile, spawnSync } from "node:child_process";

const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export type DbTarget = { host: string; port: string; user: string; password: string; db: string };

/**
 * 쓰기 SQL 이 운영 DB 로 가지 않도록 URL 을 파싱해 로컬 호스트만 허용하고, 원본 문자열은 psql 에 넘기지 않는다.
 * 쿼리(?hostaddr=…)·프래그먼트(#…) 가 있으면 거부하고, 나머지는 -h/-p/-U/-d 와 PGPASSWORD 로 분해해 호출한다(libpq 가 URL 옵션을 볼 일이 없다).
 */
export function parseLocalDb(url: string): DbTarget {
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
export const target = parseLocalDb(DB_URL);

export type Out = { ok: boolean; rows: string[]; code: string | null; message: string | null };

/** SQL 을 service_role(기본 postgres) 또는 사용자 세션(uid) 권한으로 실행한다. 행은 `|` 로 이어 한 줄씩 */
export function sql(query: string, as?: string, role: "authenticated" | "anon" | "service_role" = "authenticated"): Out {
  const pre = as ? `set role ${role}; select set_config('request.jwt.claims', '{"sub":"${as}","role":"${role}"}', false);\n` : "";
  const r = spawnSync("psql", ["--no-psqlrc", "-h", target.host, "-p", target.port, "-U", target.user, "-d", target.db, "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", pre + query], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", PGPASSWORD: target.password, NODE_ENV: "test" } });
  const code = /ERROR:\s+(\w{5}):/.exec(r.stderr)?.[1] ?? null;
  // set_config 의 결과 한 줄을 버린다
  const lines = r.stdout.split("\n").filter(Boolean).slice(as ? 1 : 0);
  return { ok: r.status === 0, rows: lines, code, message: /ERROR:\s+\w{5}:\s+(.*)/.exec(r.stderr)?.[1]?.trim() ?? null };
}


/** 동시 실행 테스트용 비동기판(sql 과 같은 규칙) */
export function sqlAsync(query: string, as: string, role: "authenticated" | "service_role" = "service_role"): Promise<Out> {
  const pre = `set role ${role}; select set_config('request.jwt.claims', '{"sub":"${as}","role":"${role}"}', false);\n`;
  const args = ["--no-psqlrc", "-h", target.host, "-p", target.port, "-U", target.user, "-d", target.db, "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", pre + query];
  return new Promise((resolve) => {
    execFile("psql", args, { encoding: "utf8", env: { PATH: process.env.PATH ?? "", PGPASSWORD: target.password, NODE_ENV: "test" } }, (error, stdout, stderr) => {
      const code = /ERROR:\s+(\w{5}):/.exec(stderr)?.[1] ?? null;
      resolve({ ok: !error, rows: stdout.split("\n").filter(Boolean).slice(1), code, message: /ERROR:\s+\w{5}:\s+(.*)/.exec(stderr)?.[1]?.trim() ?? null });
    });
  });
}
