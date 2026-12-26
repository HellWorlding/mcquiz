import { err, type Result } from "@/shared/result";
import { groupModeOverview, validateCategoryName, validateShortName, type Category, type ModeOverview } from "../domain/category";
import { attempt, publicOnly, requireAdmin } from "./guards";
import type { CatalogDeps } from "./ports";

/**
 * 홈·모드 목록용 읽기 모델. DB 를 한 번만 묻는다 (과목마다 따로 묻지 않는다).
 * 로그인 사용자는 RLS 가, 게스트는 공개 과목만 돌려주는 SQL 함수가 거른다. 여기서는 묶기만 한다.
 */
export async function modeOverview(deps: CatalogDeps): Promise<ModeOverview> {
  return groupModeOverview(await deps.categories.overview(publicOnly(deps)));
}

/** 볼 수 있는 대분류 (읽을 수 있는 과목이 든 것만, 관리자는 전부). 게스트는 표를 읽을 수 없어 빈 목록 */
export async function listCategories(deps: CatalogDeps): Promise<Category[]> {
  if (!deps.user) return [];
  return deps.categories.list();
}

// ---------------- 대분류 관리 (관리자) ----------------
// 먼저 관리자를 확인한다. 그래도 RLS 에 막히거나 그 사이 지워져 0행이 바뀌면 리포지토리가 "찾을 수 없습니다" 로 실패한다.

const NOT_FOUND = "대분류를 찾을 수 없습니다.";
const duplicate = (name: string) => `이미 있는 대분류 이름입니다: ${name}`;

/** DB 유일 제약(categories_name_key) 오류를 읽기 쉬운 문구로. 미리 확인한 뒤에도 동시에 만들면 여기로 온다 */
async function attemptNamed<T>(name: string, fn: () => Promise<T>): Promise<Result<T>> {
  const r = await attempt(fn);
  if (!r.ok && /categories_name_key|duplicate key/i.test(r.error)) return err(duplicate(name));
  return r;
}

/** 대분류 만들기. 순서는 맨 뒤 */
export async function createCategory(deps: CatalogDeps, input: { name: string }): Promise<Result<Category>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const name = validateCategoryName(input.name);
  if (!name.ok) return name;
  return attemptNamed(name.data, async () => {
    const all = await deps.categories.list();
    if (all.some((c) => c.name === name.data)) throw new Error("duplicate key");
    return deps.categories.create(name.data, all.reduce((max, c) => Math.max(max, c.sort), 0) + 1);
  });
}

export async function renameCategory(deps: CatalogDeps, input: { id: string; name: string }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const name = validateCategoryName(input.name);
  if (!name.ok) return name;
  return attemptNamed(name.data, async () => {
    const all = await deps.categories.list();
    const current = all.find((c) => c.id === input.id);
    if (!current) throw new Error(NOT_FOUND);
    if (current.name === name.data) return;
    if (all.some((c) => c.name === name.data)) throw new Error("duplicate key");
    await deps.categories.update(input.id, { name: name.data });
  });
}

/**
 * 순서 한 칸 옮기기. sort 가 서로 다르면 두 행의 sort 만 맞바꾸고, 같은 값이 섞여 있을 때만 화면 순서대로 1..n 으로 다시 매긴다.
 * 행마다 따로 쓰므로 원자적이지 않다 (한 번에 처리하는 SQL 함수는 다음 DB 조각에서).
 */
export async function moveCategory(deps: CatalogDeps, input: { id: string; direction: "up" | "down" }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  return attempt(async () => {
    const all = await deps.categories.list();
    const i = all.findIndex((c) => c.id === input.id);
    if (i < 0) throw new Error(NOT_FOUND);
    const j = input.direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= all.length) return;
    if (new Set(all.map((c) => c.sort)).size === all.length) {
      const [from, to] = [all[i].sort, all[j].sort];
      await deps.categories.update(all[i].id, { sort: to });
      await deps.categories.update(all[j].id, { sort: from });
      return;
    }
    const next = [...all];
    [next[i], next[j]] = [next[j], next[i]];
    for (const [k, c] of next.entries()) if (c.sort !== k + 1) await deps.categories.update(c.id, { sort: k + 1 });
  });
}

/** 지우면 그 대분류의 과목은 대분류 없음("기타")이 된다 (FK on delete set null) */
export async function deleteCategory(deps: CatalogDeps, input: { id: string }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  return attempt(async () => {
    if (!(await deps.categories.list()).some((c) => c.id === input.id)) throw new Error(NOT_FOUND);
    await deps.categories.delete(input.id);
  });
}

/** 과목을 대분류에 배정 (categoryId null 이면 대분류 없음). 개인 과목은 원 과목의 대분류를 따르므로 배정할 수 없다 */
export async function setSubjectCategory(deps: CatalogDeps, input: { subjectId: string; categoryId: string | null }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  return attempt(async () => {
    const subject = await deps.subjects.byId(input.subjectId, { publicOnly: false });
    if (!subject) throw new Error("과목을 찾을 수 없습니다.");
    if (subject.visibility === "personal") throw new Error("개인 과목은 대분류를 가질 수 없습니다. 원 과목의 대분류를 따릅니다.");
    if (input.categoryId !== null && !(await deps.categories.list()).some((c) => c.id === input.categoryId)) throw new Error(NOT_FOUND);
    await deps.subjects.setCategory(input.subjectId, input.categoryId);
  });
}

/** 과목의 짧은 이름 (빈 값이면 지운다 → 화면은 과목 이름을 쓴다). 개인 과목은 관리자 경로로 고치지 않는다 */
export async function setSubjectShortName(deps: CatalogDeps, input: { subjectId: string; shortName: string | null }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const name = validateShortName(input.shortName);
  if (!name.ok) return name;
  return attempt(async () => {
    const subject = await deps.subjects.byId(input.subjectId, { publicOnly: false });
    if (!subject) throw new Error("과목을 찾을 수 없습니다.");
    if (subject.visibility === "personal") throw new Error("개인 과목에는 짧은 이름을 붙일 수 없습니다.");
    await deps.subjects.setShortName(input.subjectId, name.data);
  });
}
