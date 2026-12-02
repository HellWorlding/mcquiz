/**
 * .env.local → .env 순서로 환경변수를 올린다 (셸에 이미 있는 변수는 그대로 — DB 를 셸 변수로 바꿔 가리키는 사용을 막지 않는다).
 * 예외: OpenAI·임베딩 키(`OPENAI_*`, `EMBEDDING_*`)는 `.env.local` 이 셸을 **덮어쓴다** — 셸 프로필에 남은 옛 OPENAI_API_KEY 가
 * `sources embed` 를 401 로 깨뜨린 일(2026-12-02). 이 키들은 프로젝트 안에서 `.env.local` 이 기준이다.
 * `@/shared/env` 는 import 시점에 process.env 를 읽으므로 cli.ts 의 **첫 import** 여야 한다 (명령 모듈은 이 뒤에 동적으로 import 한다).
 */
import { existsSync, readFileSync } from "node:fs";
import { config, parse } from "dotenv";

const OVERRIDE = /^(OPENAI_|EMBEDDING_)/;

if (existsSync(".env.local")) {
  for (const [k, v] of Object.entries(parse(readFileSync(".env.local")))) if (OVERRIDE.test(k)) process.env[k] = v;
}
config({ path: ".env.local", quiet: true });
config({ quiet: true });
