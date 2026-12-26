import "server-only";
import { getAuthUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import { makeCurriculumDeps, makeImageDeps } from "./make-deps";

/** 요청의 쿠키 세션 사용자(토큰, 프로필 조회 없음) + RLS 클라이언트 (서버 액션·페이지 로더용) */
export async function sessionDeps() {
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  return makeCurriculumDeps(db, user);
}

export async function sessionImageDeps() {
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  return makeImageDeps(db, user);
}
