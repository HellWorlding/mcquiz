#!/usr/bin/env node
/**
 * 로컬 화면 검사용 개발 서버: npm run dev:local [-- --dir <사본 폴더>] [--port 3100]
 *
 * .env.local 은 운영 DB 를 가리킨다. 이 스크립트는 그 파일을 읽지도 고치지도 않고,
 * 로컬 Supabase 의 URL·키를 프로세스 환경변수로 넣어 덮는다(Next 는 이미 있는 환경변수를 .env 파일로 덮지 않는다).
 *
 * 1) 로컬 Supabase 가 꺼져 있으면 db:start 와 같은 옵션으로 켠다
 * 2) `supabase status -o env` 로 URL·키를 읽고, URL 이 127.0.0.1·localhost 가 아니면 멈춘다
 * 3) <dir>(기본: 지금 폴더) 에서 next dev --hostname 127.0.0.1 --port <port> 를 띄운다
 *
 * 샌드박스 안 에이전트는 포트를 못 열어서, HK 가 excludedCommands 에 "npm run dev:local *" 를 넣어 둔다
 * (.claude/docs/sandbox.md). 명령은 저장소 루트에서 단독으로 실행해야 매칭된다.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { resolve } from "node:path";

const SERVICES_OFF = "realtime,storage-api,imgproxy,edge-runtime,logflare,vector,supavisor";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dir = resolve(option("dir", process.cwd()));
const port = option("port", "3100");

function fail(message) {
  console.error(`[dev:local] ${message}`);
  process.exit(1);
}

function readStatus() {
  const r = spawnSync("supabase", ["status", "-o", "env"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const env = {};
  for (const line of r.stdout.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  return env.API_URL ? env : null;
}

let status = readStatus();
if (!status) {
  console.log("[dev:local] 로컬 Supabase 를 켭니다…");
  const r = spawnSync("supabase", ["start", "-x", SERVICES_OFF], { stdio: "inherit" });
  if (r.status !== 0) fail("supabase start 실패");
  status = readStatus();
}
if (!status) fail("supabase status 를 읽지 못했습니다");

const url = new URL(status.API_URL);
if (!LOCAL_HOSTS.has(url.hostname)) fail(`로컬 주소가 아닙니다: ${status.API_URL}`);
const anonKey = status.ANON_KEY ?? status.PUBLISHABLE_KEY;
const serviceKey = status.SERVICE_ROLE_KEY ?? status.SECRET_KEY;
if (!anonKey || !serviceKey) fail("로컬 키를 찾지 못했습니다(ANON_KEY·SERVICE_ROLE_KEY)");

const modules = resolve(dir, "node_modules");
if (!existsSync(resolve(modules, "next"))) fail(`${dir} 에 node_modules 가 없습니다. 그 폴더에서 npm ci 를 먼저 하세요`);
if (lstatSync(modules).isSymbolicLink()) fail(`${modules} 가 심볼릭 링크입니다. Turbopack 이 못 읽으니 npm ci 로 까세요`);

console.log(`[dev:local] ${dir} → http://127.0.0.1:${port} (DB ${status.API_URL})`);
const child = spawn(resolve(modules, ".bin/next"), ["dev", "--hostname", "127.0.0.1", "--port", port], {
  cwd: dir,
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
