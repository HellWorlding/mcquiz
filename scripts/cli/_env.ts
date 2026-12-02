/**
 * .env.local → .env 순서로 환경변수를 올린다. `.env.local` 은 셸에 이미 있는 같은 이름의 변수를 **덮어쓴다**(override) —
 * 프로젝트 안에서는 `.env.local` 이 기준이고, 셸 프로필에 남은 옛 키(예: 폐기된 OPENAI_API_KEY)가 CLI 를 깨뜨리지 않게. `@/shared/env` 는 import 시점에 process.env 를 읽으므로
 * cli.ts 의 **첫 import** 여야 한다 (명령 모듈은 이 뒤에 동적으로 import 한다).
 */
import { config } from "dotenv";

config({ path: ".env.local", override: true, quiet: true });
config({ quiet: true });
