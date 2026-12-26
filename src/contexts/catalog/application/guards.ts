import { err, ok, type Result } from "@/shared/result";
import type { AuthUser } from "@/contexts/access";
import type { CatalogDeps } from "./ports";

export function requireUser(deps: CatalogDeps): Result<AuthUser> {
  if (!deps.user) return err("로그인이 필요합니다.");
  return ok(deps.user);
}

/** 관리자만. 관리자 여부는 프로필에서 읽으므로 여기서만 기다린다 */
export async function requireAdmin(deps: CatalogDeps): Promise<Result<AuthUser>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  if (!(await deps.isAdmin())) return err("관리자만 할 수 있습니다.");
  return ok(deps.user);
}

/** 리포지토리 예외를 Result 로 */
export async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await fn());
  } catch (e) {
    return err((e as Error).message);
  }
}

/** 게스트(비로그인) 읽기는 공개 과목만 */
export const publicOnly = (deps: CatalogDeps) => ({ publicOnly: deps.user === null });
