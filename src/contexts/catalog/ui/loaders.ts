import "server-only";
import { cache } from "react";
import type { Result } from "@/shared/result";
import { guarded } from "./guarded";
import { sessionDb } from "@/shared/db/server";
import { requestLimiter } from "@/shared/request-limit";
import { getAuthUser, sessionIsAdmin, startProfile } from "@/contexts/access/server";
import type { Collection, Question, QuestionSet, Subject, Unit } from "../domain/types";
import type { Category } from "../domain/category";
import { buildTree, type TreeNode } from "../domain/tree";
import { groupModeOverview, type LearningMode, type ModeOverview } from "../domain/category";
import { toShellOverview, type ShellOverview } from "../domain/shell";
import { resolveModeStep, type ModeStep } from "../domain/mode-step";
import { hideInOverview, visibleOverview, type HiddenInOverview } from "../domain/visible-overview";
import { makeApi } from "../application/api";
import { modeOverview } from "../application/categories";
import { makeAddressDeps, makeCatalogDeps } from "../infrastructure/make-deps";
import { resolveOldCategory, resolveSubjectPath, type SubjectLocation } from "../application/address";
import { subjectHref } from "../domain/address";
import { cachedPublicOverviewRows } from "../infrastructure/public-overview";

/**
 * 페이지(서버 컴포넌트)용 로더. 요청당 한 번 deps 를 만든다.
 * 로그인 사용자·비로그인 방문자 모두 RLS 세션 클라이언트로 읽는다.
 * 사용자는 토큰에서만 읽고 프로필(관리자 여부)은 기다리지 않는다 — 과목 읽기가 바로 시작하고, 프로필은 나란히 와서 관리자 판단에서만 기다린다.
 */
const sessionCatalog = cache(async () => {
  // 비로그인도 세션(anon) 클라이언트: 공개 과목만 보이는 것은 DB 의 anon 정책이 결정한다 (service role 게스트 경로 제거, 검토 B2)
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  if (user) startProfile();
  const deps = makeCatalogDeps(db, user, { ai: null, isAdmin: sessionIsAdmin });
  return { deps, api: makeApi(deps), user, guest: !user };
});

export const catalogApi = async () => (await sessionCatalog()).api;

/**
 * 사용자 조회(auth.getUser + 프로필)를 기다리지 않는 세션 클라이언트 읽기. 보이는 범위는 DB 정책(RLS)만 정한다:
 * 비로그인(anon)은 공개 과목만, 로그인은 읽을 수 있는 과목(readable_subject_ids)만. 그래서 코드의 게스트 거름(publicOnly)이 필요 없다.
 * 리포지토리(과목·단원)만 돌려준다: 사용자를 모르는 deps(user: null)로 만든 api 의 use case 는 로그인 사용자도 게스트로 다루므로
 * (게스트 거름·관리자 판단) 여기서 내보내지 않는다. 사용자에 따라 코드가 다르게 읽는 것은 catalogApi() 로 읽는다
 */
const rlsCatalog = cache(async () => {
  const { subjects, units } = makeCatalogDeps(await sessionDb(), null, { ai: null });
  return { subjects, units };
});

/**
 * 과목 하나 (RLS 만으로 거른다). 사용자 조회를 기다리지 않으므로 화면이 과목과 사용자를 함께 읽을 때 쓴다. 읽을 수 없으면 null.
 * 주의: ADMIN_EMAIL 계정의 관리자 플래그는 사용자 조회(access 의 getCurrentUser, 같은 요청의 Nav 등)가 처음 켠다. 이 읽기는 그 쓰기를 기다리지 않으므로
 * 그 요청에서는 관리자 범위가 아직 안 보일 수 있다(제한 과목이면 404 한 번, 다시 불러오면 정상)
 */
export async function getSubjectByRls(id: string): Promise<Subject | null> {
  return (await rlsCatalog()).subjects.byId(id, { publicOnly: false });
}

/** 단원 트리 (RLS 만으로 거른다). 사용자 조회를 기다리지 않는다. 요청당 실행기(requestLimiter)를 거치지 않는 조회 한 번 */
export async function getUnitTreeByRls(subjectId: string): Promise<TreeNode<Unit>[]> {
  return buildTree(await (await rlsCatalog()).units.list(subjectId));
}

export async function listSubjects(): Promise<Subject[]> {
  return (await catalogApi()).listSubjects();
}
export async function getSubject(id: string): Promise<Subject | null> {
  return (await catalogApi()).getSubject(id);
}
/** 볼 수 있는 대분류 (관리자는 전부). sort·이름 순 */
export async function listCategories(): Promise<Category[]> {
  return (await catalogApi()).listCategories();
}
/** 레슨의 개념 확인 문항 id (번호순). 읽을 수 없는 레슨은 빈 목록 */
export async function listLessonCheckIds(lessonId: string): Promise<string[]> {
  return (await catalogApi()).lessonCheckIds(lessonId);
}
export async function listUnits(subjectId: string): Promise<Unit[]> {
  return (await catalogApi()).listUnits(subjectId);
}
/** 단원 트리. 같은 화면의 다른 로더와 요청당 동시 상한(requestLimiter)을 나눠 쓴다 */
export async function getUnitTree(subjectId: string): Promise<TreeNode<Unit>[]> {
  const api = await catalogApi();
  return requestLimiter()(() => api.unitTree(subjectId));
}
export async function expandUnitIds(unitIds: string[]): Promise<string[]> {
  return (await catalogApi()).expandUnitIds(unitIds);
}
export async function listCollections(subjectId: string): Promise<Collection[]> {
  return (await catalogApi()).listCollections(subjectId);
}
export async function getCollection(id: string): Promise<Collection | null> {
  return (await catalogApi()).getCollection(id);
}
export async function listSets(subjectId: string): Promise<Result<QuestionSet[]>> {
  return (await catalogApi()).listSets(subjectId);
}
/** 관리자 화면: 모든 과목의 세트 (문항 수 포함) */
export async function listAllSets(): Promise<QuestionSet[]> {
  const { deps } = await sessionCatalog();
  return deps.sets.listAll();
}
export async function getSet(id: string): Promise<QuestionSet | null> {
  return (await catalogApi()).getSet(id);
}
/** 단원별 문항 수 (하위 단원 미포함, 화면에서 합산). 단원 없는 문항은 "__none__" */
/** 단원별 문항 수. 같은 화면의 다른 로더와 요청당 동시 상한(requestLimiter)을 나눠 쓴다 */
export async function countQuestionsByUnit(subjectId: string): Promise<Record<string, number>> {
  const api = await catalogApi();
  return Object.fromEntries(await requestLimiter()(() => api.questionCountsByUnit(subjectId)));
}
export async function countQuestionsByCollection(subjectId: string): Promise<Result<Record<string, number>>> {
  return guarded(async () => Object.fromEntries(await (await catalogApi()).questionCountsByCollection(subjectId)));
}
export async function getQuestionsByIds(ids: string[]): Promise<Question[]> {
  return (await catalogApi()).questionsByIds(ids);
}
export async function listSetQuestions(setId: string): Promise<Result<Question[]>> {
  return guarded(async () => {
    const api = await catalogApi();
    return api.questionsByIds(await api.questionIds({ kind: "set", setId }));
  });
}
/** 묶음에 직접 든 문항 (하위 묶음 제외, 추가 순) */
export async function listCollectionQuestions(collectionId: string): Promise<Result<Question[]>> {
  return guarded(async () => {
    const { deps, api } = await sessionCatalog();
    return api.questionsByIds([...new Set(await deps.collections.itemIds([collectionId], true))]);
  });
}

/**
 * 홈·모드 목록이 같이 쓰는 읽기 모델 (요청당 DB 한 번. 로그인은 RLS, 게스트는 공개 과목만 주는 SQL 함수).
 * 내용 0 과목은 관리자에게만 보인다는 화면 규칙을 여기 한 곳에서 적용한다
 */
const visibleModeOverview = cache(async (): Promise<ModeOverview> => {
  const { deps } = await sessionCatalog();
  // 게스트의 읽기 모델은 공개 과목뿐이라 사람마다 같다 → 요청 간 캐시(2026-12-26 결정, 운영 빌드만). 로그인 사용자는 RLS 로 매번 읽는다
  if (!deps.user) return visibleOverview(groupModeOverview(await cachedPublicOverviewRows()), { showEmpty: false });
  const [overview, admin] = await Promise.all([modeOverview(deps), deps.isAdmin()]);
  return visibleOverview(overview, { showEmpty: admin });
});

/** 모드 목록 틀(/learn/[mode] 의 loading)용 공개 대분류·과목 이름 (요청 간 캐시, 사용자 무관). 내용 0 과목은 뺀다(일반 사용자 화면 규칙) */
export async function loadModeShell(): Promise<ShellOverview> {
  return toShellOverview(visibleOverview(groupModeOverview(await cachedPublicOverviewRows()), { showEmpty: false }));
}

/** 숨김은 값 또는 아직 오는 중인 약속으로 받는다: 읽기 모델과 숨김 조회를 함께 기다린다 */
type HiddenArg = HiddenInOverview | undefined | Promise<HiddenInOverview | undefined>;

/** 첫 화면 학습 모드 칸·이어서 줄용. hidden: 내가 숨긴 대분류·과목 (D-053, 학습 컨텍스트가 준다) */
export async function loadModeOverview(hidden?: HiddenArg): Promise<Result<ModeOverview>> {
  return guarded(async () => {
    const [overview, h] = await Promise.all([visibleModeOverview(), hidden]);
    return h ? hideInOverview(overview, h) : overview;
  });
}

/** 모드 목록(/learn/[mode]) 단계. 이미 거른 읽기 모델에서 단계만 고른다 (showEmpty: true = 다시 거르지 않음) */
export async function loadModeStep(mode: LearningMode, cat?: string | null, hidden?: HiddenArg, opts: { noSkip?: boolean } = {}): Promise<Result<ModeStep>> {
  return guarded(async () => {
    const [overview, h] = await Promise.all([visibleModeOverview(), hidden]);
    return resolveModeStep((h ? hideInOverview(overview, h) : overview)[mode], cat, { showEmpty: true, noSkip: opts.noSkip });
  });
}

/** 주소 해석 deps: 요청당 한 번. 로그인 여부는 토큰에서만 읽는다(프로필 조회 없음) */
const addressDeps = cache(async () => {
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  return makeAddressDeps(db, { guest: !user });
});

/** 키워드 주소 `<대분류>/<과목>[/<단원>…]` → 과목·단원 (주소 2/4). 못 찾거나 읽을 수 없으면 ok(null) */
export async function resolveAddress(input: { category: string; subject: string; units?: readonly string[] }): Promise<Result<SubjectLocation | null>> {
  return resolveSubjectPath(await addressDeps(), input);
}

/**
 * 경로 표시(주소 3/4)의 대분류 이름. 새로 읽지 않는다: 로그인은 같은 요청의 주소 해석(resolveAddress)이 과목과 함께 읽은 값,
 * 게스트는 공개 읽기 모델(모드 목록 틀과 같은 것, 운영은 요청 간 캐시). 모르면 null — 화면이 칸 키워드를 대신 쓴다. 던지지 않는다
 */
export async function loadCategoryName(categoryId: string): Promise<string | null> {
  const { categoryNames } = await addressDeps();
  if (categoryNames.has(categoryId)) return categoryNames.get(categoryId) ?? null;
  const rows = await cachedPublicOverviewRows().catch(() => []);
  return rows.find((r) => r.categoryId === categoryId)?.categoryName ?? null;
}

/** 옛 대분류 키워드 → 대분류 id (읽을 수 없으면 null) */
export async function resolveOldCategorySlug(segment: string): Promise<Result<string | null>> {
  return resolveOldCategory(await addressDeps(), segment);
}

/** 과목 id 만 아는 링크용: 그 모드의 과목 키워드 주소. 못 풀면(읽을 수 없음·DB 오류) 옛 id 주소 — 그 주소도 지금 주소로 넘어가거나 404 다. 던지지 않는다 */
export async function subjectHrefOf(mode: LearningMode, subjectId: string): Promise<string> {
  const r = await resolveAddress({ category: "", subject: subjectId }).catch(() => null);
  return r?.ok && r.data ? subjectHref(mode, r.data.address) : `/learn/${mode}/${encodeURIComponent(subjectId)}`;
}
