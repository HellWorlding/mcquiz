import type { Db } from "@/shared/db/types";
import { adminFlag, type AuthUser, type CurrentUser } from "@/contexts/access";
import type { AiParser, CatalogDeps, MarkdownProbe, TextExtractor } from "../application/ports";
import { makeApi, type CatalogApi } from "../application/api";
import { subjectRepo } from "./supabase/subject.repo";
import { categoryRepo } from "./supabase/category.repo";
import { unitRepo } from "./supabase/unit.repo";
import { questionRepo } from "./supabase/question.repo";
import { setRepo } from "./supabase/set.repo";
import { collectionRepo } from "./supabase/collection.repo";
import { addressRepo } from "./supabase/address.repo";
import type { AddressDeps } from "../application/address";
import { openAiParser, type UnitExcerptProvider } from "./openai";
import { extractText } from "./text-extract";
import { remarkProbe } from "./markdown-probe";

export type CatalogExtra = {
  /** 기본은 OPENAI_API_KEY 가 있으면 OpenAI 어댑터, 없으면 null. 테스트·스크립트(--no-ai)는 null 을 넘긴다 */
  ai?: AiParser | null;
  /** AI 단원 분류에 줄 후보 단원 자료 발췌 (Knowledge 공개 API 어댑터, 선택) */
  excerpts?: UnitExcerptProvider;
  extractText?: TextExtractor;
  /** 본문 점검용 마크다운 파서. 기본은 remark (화면 렌더러와 같은 설정) */
  markdownProbe?: MarkdownProbe;
  /** 관리자 여부(DB 프로필)를 늦게 읽는 함수. 없으면 user 에 실린 isAdmin(CurrentUser) — 토큰 사용자만 넘기면 관리자가 아닌 것으로 본다 */
  isAdmin?: () => Promise<boolean>;
};

/**
 * db 는 세션 클라이언트(RLS) 또는 service role. user 가 null 이면 게스트로 보고 공개 과목만 읽는다
 * (service role 로 게스트 모드를 돌릴 때 필요한 필터. 세션 클라이언트에서는 RLS 가 이미 거른다).
 * user 는 프로필까지 읽은 CurrentUser 도, 토큰 사용자(AuthUser) + extra.isAdmin 도 된다.
 */
export function makeCatalogDeps(db: Db, user: AuthUser | CurrentUser | null, extra: CatalogExtra = {}): CatalogDeps {
  return {
    user,
    isAdmin: extra.isAdmin ?? (async () => adminFlag(user)),
    subjects: subjectRepo(db),
    categories: categoryRepo(db),
    units: unitRepo(db),
    questions: questionRepo(db),
    sets: setRepo(db),
    collections: collectionRepo(db),
    ai: extra.ai === undefined ? openAiParser({ excerpts: extra.excerpts }) : extra.ai,
    extractText: extra.extractText ?? extractText,
    markdownProbe: extra.markdownProbe ?? remarkProbe,
  };
}

export function makeCatalogApi(db: Db, user: AuthUser | CurrentUser | null, extra: CatalogExtra = {}): CatalogApi {
  return makeApi(makeCatalogDeps(db, user, extra));
}

/**
 * 키워드 주소 해석 deps (주소 2/4). db 는 세션 클라이언트 — 로그인이면 RLS, 게스트(guest)면 공개 과목만 다루는 정의자 함수.
 * categoryNames: 로그인 해석이 과목과 함께 읽은 대분류 이름 (대분류 id → 이름, 경로 표시용 주소 3/4). 게스트 함수는 이름을 주지 않아 비어 있다
 */
export function makeAddressDeps(db: Db, opts: { guest: boolean }): AddressDeps & { categoryNames: ReadonlyMap<string, string | null> } {
  const categoryNames = new Map<string, string | null>();
  return { addresses: addressRepo(db, { ...opts, categoryNames }), units: unitRepo(db), categoryNames };
}
