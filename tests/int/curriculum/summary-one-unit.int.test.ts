import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSummaryMap, getSummaryUnit, type SummaryUnitRef } from "@/contexts/curriculum";
import { makeCurriculumDeps } from "@/contexts/curriculum/server";
import { summaryRepo } from "@/contexts/curriculum/infrastructure/supabase/curriculum.repo";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 키워드 요약 목차 → 강 화면의 저장소 읽기 (2026-12-26 결정 "로드맵처럼"): 본문 없는 목록(listIndex)과 고른 행만 읽기(listSome),
 * body.units 가 있는 단원 행 읽기(listWithUnitParts, json 경로 필터)를
 * 실제 PostgREST 필터·RLS 로 확인한다. 가짜 저장소는 .or() 필터 문법과 RLS 를 흉내 내지 않는다. 문장·단원 이름은 전부 지어낸 것
 */
describe("키워드 요약 목차·강 화면 저장소 (listIndex·listSome)", () => {
  const admin = serviceDb();
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => {
    for (const c of cleanups.reverse()) await c();
  });
  type U = Awaited<ReturnType<typeof userDb>>;
  const asUser = (u: U, isAdmin = false): CurrentUser => ({ id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null });

  let subject: string;
  let A: string;
  let B: string;
  let C: string;
  let units: SummaryUnitRef[];
  let member: U;
  let outsider: U;
  let boss: U;
  const kw = (term: string) => ({ keywords: [{ term, desc: "지어낸 설명", star: true }] });
  const unitIds = (rows: { unitId: string | null }[]) => rows.map((r) => r.unitId ?? "subject").sort();

  beforeAll(async () => {
    const s = await tempSubject("restricted");
    cleanups.push(s.cleanup);
    subject = s.id;
    const { data, error } = await admin
      .schema("catalog")
      .from("units")
      .insert([1, 2, 3].map((no) => ({ subject_id: subject, no, sort: no, title: `가상 단원 ${no} ${tag}` })))
      .select("id, no")
      .order("no");
    if (error) throw error;
    [A, B, C] = data!.map((u) => u.id);
    units = data!.map((u) => ({ id: u.id, parentId: null, no: u.no, title: `가상 단원 ${u.no}`, sort: u.no ?? 0 }));
    const { error: e2 } = await admin.schema("curriculum").from("summaries").insert([
      { subject_id: subject, unit_id: null, body: { conclusion: "지어낸 결론" }, status: "published" },
      { subject_id: subject, unit_id: A, body: kw("가 키워드"), status: "published" },
      { subject_id: subject, unit_id: B, body: kw("나 초안 키워드"), status: "draft" },
      { subject_id: subject, unit_id: C, body: kw("다 키워드"), status: "published" },
    ]);
    if (e2) throw e2;
    member = await userDb(`summary-unit-member-${tag}@example.com`);
    outsider = await userDb(`summary-unit-outsider-${tag}@example.com`);
    boss = await userDb(`summary-unit-admin-${tag}@example.com`, undefined, { admin: true });
    const { error: e3 } = await admin.schema("access").from("subject_members").insert({ subject_id: subject, user_id: member.id });
    if (e3) throw e3;
  });

  it("(a) 학습자 listIndex 에는 초안 단원 행이 없다, 편집자(관리자)에게는 초안도 상태와 함께", async () => {
    expect(unitIds(await summaryRepo(member.db).listIndex(subject))).toEqual(["subject", A, C].sort());
    const all = await summaryRepo(boss.db).listIndex(subject);
    expect(unitIds(all)).toEqual(["subject", A, B, C].sort());
    expect(all.find((r) => r.unitId === B)?.status).toBe("draft");
  });

  it("(b) listSome(단원 A, 과목 단위 포함) 은 과목 행과 A 행만 (or 필터)", async () => {
    const rows = await summaryRepo(member.db).listSome(subject, { unitId: A, subjectLevel: true });
    expect(unitIds(rows)).toEqual(["subject", A].sort());
    expect(rows.find((r) => r.unitId === A)?.body).toMatchObject(kw("가 키워드"));
  });

  it("(c) listSome(단원 A, 과목 단위 빼고) 는 A 행만", async () => {
    expect(unitIds(await summaryRepo(member.db).listSome(subject, { unitId: A, subjectLevel: false }))).toEqual([A]);
  });

  it("(d) listSome(단원 없음, 과목 단위) 는 과목 행만", async () => {
    expect(unitIds(await summaryRepo(member.db).listSome(subject, { unitId: null, subjectLevel: true }))).toEqual(["subject"]);
  });

  it("(e) 제한 과목 비회원은 listIndex·listSome 모두 0행", async () => {
    expect(await summaryRepo(outsider.db).listIndex(subject)).toEqual([]);
    expect(await summaryRepo(outsider.db).listSome(subject, { unitId: A, subjectLevel: true })).toEqual([]);
  });

  it("학습자는 초안 단원을 골라도 본문을 못 읽는다, uuid 아닌 값은 필터에 넣지 않는다", async () => {
    expect(await summaryRepo(member.db).listSome(subject, { unitId: B, subjectLevel: false })).toEqual([]);
    expect(await summaryRepo(member.db).listSome(subject, { unitId: "x),unit_id.not.is.null", subjectLevel: false })).toEqual([]);
  });

  it("listWithUnitParts 는 body.units 키가 있는 단원 행만 (과목 단위 행·units 없는 단원 행은 빼고), 강 화면은 다른 단원 행의 경로 칸도 보인다", async () => {
    const s = await tempSubject("restricted");
    cleanups.push(s.cleanup);
    const { data, error } = await admin
      .schema("catalog")
      .from("units")
      .insert([1, 2].map((no) => ({ subject_id: s.id, no, sort: no, title: `가상 단원 ${no}` })))
      .select("id, no")
      .order("no");
    if (error) throw error;
    const [X, Y] = data!.map((u) => u.id);
    const ref: SummaryUnitRef[] = data!.map((u) => ({ id: u.id, parentId: null, no: u.no, title: `가상 단원 ${u.no}`, sort: u.no ?? 0 }));
    const { error: e2 } = await admin.schema("curriculum").from("summaries").insert([
      { subject_id: s.id, unit_id: null, body: { conclusion: "지어낸 결론", units: [] }, status: "published" },
      { subject_id: s.id, unit_id: X, body: { ...kw("엑스 키워드"), units: [{ unit_path: ["가상 단원 2"], keywords: [{ term: "와이로 가는 칸", desc: "", star: false }] }] }, status: "published" },
    ]);
    if (e2) throw e2;
    expect(unitIds(await summaryRepo(boss.db).listWithUnitParts(s.id))).toEqual([X]);
    expect(await summaryRepo(outsider.db).listWithUnitParts(s.id)).toEqual([]);
    const deps = makeCurriculumDeps(boss.db, asUser(boss, true));
    const y = await getSummaryUnit(deps, { subjectId: s.id, units: ref, hidden: new Set(), unitId: Y });
    if (!y.ok || !y.data) throw new Error("Y 를 읽지 못함");
    expect(y.data.sections.flatMap((x) => x.keywords.map((k) => k.term))).toEqual(["와이로 가는 칸"]);
  });

  it("use case: 학습자 목차는 초안 단원을 흐리게, 강 화면은 초안 단원이 404(null)이고 C 는 C 만", async () => {
    const deps = makeCurriculumDeps(member.db, asUser(member));
    const none = new Set<string>();
    const map = await getSummaryMap(deps, { subjectId: subject, units, hidden: none });
    if (!map.ok) throw new Error(map.error);
    expect(map.data.conclusion).toBe("지어낸 결론");
    expect(map.data.stops.map((s) => [s.id, s.enabled])).toEqual([[A, true], [B, false], [C, true]]);
    const draft = await getSummaryUnit(deps, { subjectId: subject, units, hidden: none, unitId: B });
    if (!draft.ok) throw new Error(draft.error);
    expect(draft.data).toBeNull();
    const third = await getSummaryUnit(deps, { subjectId: subject, units, hidden: none, unitId: C.toUpperCase() });
    if (!third.ok || !third.data) throw new Error("C 를 읽지 못함");
    expect(third.data.prev?.id).toBe(A);
    expect(third.data.next).toBeNull();
    expect(third.data.sections.flatMap((s) => s.keywords.map((k) => k.term))).toEqual(["다 키워드"]);
  });
});
