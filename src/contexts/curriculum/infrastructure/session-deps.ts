import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import { makeCurriculumDeps, makeImageDeps } from "./make-deps";

/** 요청의 쿠키 세션 사용자 + RLS 클라이언트 (서버 액션·페이지 로더용) */
export async function sessionDeps() {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return makeCurriculumDeps(db, user);
}

export async function sessionImageDeps() {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return makeImageDeps(db, user);
}
