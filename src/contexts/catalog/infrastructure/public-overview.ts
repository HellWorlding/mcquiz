// server-only 를 붙이지 않는다: server.ts 를 통해 스크립트(tsx)도 이 파일을 읽는다(부르지는 않는다).
import { revalidateTag, unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { env } from "@/shared/env";
import type { ModeOverviewRow } from "../domain/category";
import { categoryRepo } from "./supabase/category.repo";

/**
 * 공개 과목 읽기 모델(catalog.guest_mode_overview)의 요청 간 캐시 (2026-12-26 결정).
 * 사용자와 무관한 값만 담는다: 쿠키 없는 anon 클라이언트로 공개(public) 과목만 돌려주는 SQL 함수를 부른다.
 * 제한·개인 과목이 섞이는 로그인 사용자의 읽기 모델(catalog.mode_overview)은 여기 넣지 않는다 — 사용자마다 매번 읽는다.
 * 반입·과목·대분류가 바뀌면 revalidatePublicOverview 로 비운다. 앱 밖(CLI)에서 바꾼 것은 REVALIDATE_SECONDS 뒤에 반영된다.
 * 운영 빌드에서만 캐시한다(usesPublicOverviewCache) — 개발 서버·e2e 는 매번 읽는다.
 */
export const PUBLIC_OVERVIEW_TAG = "catalog:public-overview";
const REVALIDATE_SECONDS = 300;

/**
 * 세션을 저장하지 않는 anon 클라이언트 (캐시 안에서는 쿠키를 읽을 수 없다).
 * DB 클라이언트는 원래 src/shared/db 에 두지만, 쿠키 없는 anon 클라이언트를 쓰는 곳이 이 캐시 하나뿐이라 여기 둔다.
 * 다른 곳에서도 필요해지면 shared/db 로 옮긴다(공유 커널이라 팀장 몫).
 */
function anonDb() {
  return createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

let cached: (() => Promise<ModeOverviewRow[]>) | undefined;

/**
 * 요청 간 캐시는 운영 빌드(next start·Vercel)에서만 쓴다.
 * 개발 서버(next dev = e2e)는 매번 읽는다: 앱 밖(CLI·e2e 시드·SQL)에서 바꾼 과목은 캐시를 비우지 못해서,
 * 서버가 뜰 때의 첫 요청(Playwright 준비 확인 GET /)이 시드 전 빈 목록을 5분 동안 붙잡아 게스트 모드 칸이 모두 "준비 중" 이 됐다.
 */
export function usesPublicOverviewCache(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv === "production";
}

/** 공개 읽기 모델 행 (운영에서는 요청 간 캐시). 캐시 함수는 처음 부를 때 만든다 — 이 파일을 읽기만 하는 스크립트·테스트가 Next 캐시를 건드리지 않게 */
export function cachedPublicOverviewRows(): Promise<ModeOverviewRow[]> {
  if (!usesPublicOverviewCache()) return categoryRepo(anonDb()).overview({ publicOnly: true });
  // 키의 v2 (v1 → v2: 주소 키워드 칸): 저장 값은 ModeOverviewRow 모양이고 Vercel 데이터 캐시는 배포를 넘어 남는다 → ModeOverviewRow 모양이 바뀌면 v2 로 올린다
  cached ??= unstable_cache(async () => categoryRepo(anonDb()).overview({ publicOnly: true }), ["catalog-public-overview-v2"], {
    tags: [PUBLIC_OVERVIEW_TAG],
    revalidate: REVALIDATE_SECONDS,
  });
  return cached();
}

/**
 * 공개 읽기 모델 캐시를 비운다. 서버 액션·라우트 처리기에서 쓰기가 끝난 뒤 부른다.
 * 다음 요청은 새로 읽는다(expire 0: 지난 값을 내주지 않는다). Next 밖(스크립트·테스트)에서는 아무것도 하지 않는다.
 */
export function revalidatePublicOverview(): void {
  try {
    revalidateTag(PUBLIC_OVERVIEW_TAG, { expire: 0 });
  } catch (e) {
    // Next 밖(스크립트·테스트: NEXT_RUNTIME 없음)에서는 캐시도 없으니 조용히 넘어간다.
    // Next 안에서 실패하면 공개 목록이 최대 REVALIDATE_SECONDS 동안 낡으므로 남긴다(쓰기 자체는 이미 성공했다)
    if (process.env.NEXT_RUNTIME) console.warn("[catalog] 공개 목록 캐시 비우기 실패 — 최대 5분 동안 지난 값이 보일 수 있다", e);
  }
}
