// server-only 를 붙이지 않는다: 스크립트(tsx)도 이 조립을 쓴다. 클라이언트 컴포넌트 유입은 eslint boundaries 가 막는다.
import { cache } from "react";
import { redirect } from "next/navigation";
import { sessionDb } from "@/shared/db/server";
import { adminDb } from "@/shared/db/admin";
import { env } from "@/shared/env";
import type { CurrentUser } from "../domain/user";
import { userFromClaims, type AuthUser } from "../domain/auth-session";

/**
 * 요청의 로그인 사용자 id·이메일. 쿠키의 접근 토큰 서명을 공개키(JWKS, 메모리 캐시)로 검사한다 — Auth 서버 왕복이 없다.
 * 프로필(관리자 여부·이름)은 담지 않으므로 로그인 여부·id 만 필요한 곳은 이것을 쓰면 프로필 조회를 기다리지 않는다.
 * 토큰이 곧 만료되면 갱신은 proxy 가 먼저 해 둔다. 서버 쪽 세션 취소는 토큰이 만료될 때(최대 1시간)까지 모른다(2026-12-26 결정).
 */
export const getAuthUser = cache(async (): Promise<AuthUser | null> => {
  const db = await sessionDb();
  try {
    const { data } = await db.auth.getClaims();
    return userFromClaims(data?.claims);
  } catch {
    return null;
  }
});

/** 현재 로그인 사용자와 프로필. 요청당 한 번만 조회한다. ADMIN_EMAIL 계정은 첫 로그인 때 관리자 플래그를 켠다. 관리자 여부는 토큰이 아니라 DB 에서 읽는다 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  if (!user) return null;
  let { data: profile } = await db.schema("access").from("profiles").select("*").eq("id", user.id).maybeSingle();
  const email = user.email.toLowerCase();
  if (env.adminEmail && email === env.adminEmail && env.serviceRoleKey && !profile?.is_admin) {
    const { data } = await adminDb()
      .schema("access")
      .from("profiles")
      .upsert({ id: user.id, email: user.email || null, is_admin: true }, { onConflict: "id" })
      .select("*")
      .single();
    if (data) profile = data;
  }
  return {
    id: user.id,
    email: user.email,
    displayName: profile?.display_name ?? null,
    isAdmin: profile?.is_admin ?? false,
    aiLimit: profile?.ai_limit ?? null,
  };
});

export async function requireUser(next?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  return user;
}

export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser("/admin");
  if (!user.isAdmin) redirect("/?error=forbidden");
  return user;
}
