import { describe, expect, it, vi } from "vitest";
import { admin, fakeDeps } from "./fakes.test-util";
import { makeApi } from "./api";
import { createSubject } from "./subjects";
import { createCollection } from "./collections";
import type { CatalogDeps } from "./ports";

/**
 * 과목 읽기는 프로필(관리자 여부)을 기다리지 않는다 (2026-12-26 결정).
 * deps.user 는 토큰 사용자, 관리자 여부는 deps.isAdmin() — 관리자 판단이 필요한 쓰기에서만 부른다.
 */
const tokenUser = { id: "admin", email: "a@x" };
function depsWithLazyAdmin(isAdmin: boolean) {
  const { deps, subjects } = fakeDeps(admin, { subjects: [{ id: "S", name: "가상 과목", visibility: "public", createdAt: "", examOnly: false }] });
  const check = vi.fn(async () => isAdmin);
  const lazy: CatalogDeps = { ...deps, user: tokenUser, isAdmin: check };
  return { deps: lazy, check, subjects };
}

describe("관리자 여부는 필요한 곳에서만 묻는다", () => {
  it("과목·단원·묶음 읽기는 isAdmin 을 부르지 않는다", async () => {
    const { deps, check } = depsWithLazyAdmin(true);
    const api = makeApi(deps);
    await api.listSubjects();
    await api.getSubject("S");
    await api.listUnits("S");
    await api.unitTree("S");
    await api.questionCountsByUnit("S");
    await api.listCollections("S");
    expect(check).not.toHaveBeenCalled();
  });
  it("관리자 쓰기는 isAdmin 을 기다려 판단한다", async () => {
    const yes = depsWithLazyAdmin(true);
    expect((await createSubject(yes.deps, "가상 새 과목", "public")).ok).toBe(true);
    expect(yes.check).toHaveBeenCalledTimes(1);
    const no = depsWithLazyAdmin(false);
    expect(await createSubject(no.deps, "가상 새 과목", "public")).toEqual({ ok: false, error: "관리자만 할 수 있습니다." });
  });
  it("공용 묶음 요청일 때만 관리자 여부를 묻는다", async () => {
    const own = depsWithLazyAdmin(false);
    const mine = await createCollection(own.deps, { subjectId: "S", parentId: null, title: "내 묶음", scope: "private" });
    expect(mine.ok && mine.data.scope).toBe("private");
    expect(own.check).not.toHaveBeenCalled();
    const shared = await createCollection(own.deps, { subjectId: "S", parentId: null, title: "공용 요청", scope: "shared" });
    expect(shared.ok && shared.data.scope).toBe("private");
    expect(own.check).toHaveBeenCalledTimes(1);
    const byAdmin = depsWithLazyAdmin(true);
    const adminShared = await createCollection(byAdmin.deps, { subjectId: "S", parentId: null, title: "공용", scope: "shared" });
    expect(adminShared.ok && adminShared.data.scope).toBe("shared");
  });
});
