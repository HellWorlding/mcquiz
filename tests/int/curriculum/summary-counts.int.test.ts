import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countSummaryBody, getSummaryMap, type SummaryUnitRef } from "@/contexts/curriculum";
import { makeCurriculumDeps } from "@/contexts/curriculum/server";
import { summaryRepo } from "@/contexts/curriculum/infrastructure/supabase/curriculum.repo";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 키워드 요약 목차의 강별 키워드·★ 수 (DB 함수 curriculum.summary_unit_counts, 2026-12-26 결정).
 * SECURITY INVOKER 라 표의 RLS 가 그대로: 학습자는 게시 행의 수만, 편집자(관리자)는 초안 수도, 제한 과목 비회원은 0행.
 * 세는 규칙이 앱의 countSummaryBody(게스트 경로가 쓰는 것)와 같은지도 본다. 문장·단원 이름은 전부 지어낸 것
 */
describe("요약 목차 키워드·★ 수 (summary_unit_counts)", () => {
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

  /** 세는 규칙의 모서리를 다 담은 본문: 맨 위 keywords(별·level 2·level 1·빈 term·term 없음·글자) + units 칸(경로 없음·빈 경로·다른 단원 경로·배열 아님) */
  const tricky = {
    keywords: [
      { term: "가상 키워드 1", desc: "지어낸 설명", star: true },
      { term: "가상 키워드 2", desc: "지어낸 설명", star: false },
      { term: "가상 키워드 3", level: 2 },
      { term: "가상 키워드 4", level: 1 },
      { term: "   ", star: true },
      { desc: "term 없음", star: true },
      "글자만",
    ],
    units: [
      { keywords: [{ term: "경로 없는 칸", star: true }] },
      { unit_path: " > ", keywords: [{ term: "구분자만 있는 경로" }] },
      { unit_path: [], keywords: [{ term: "빈 배열 경로", star: true }] },
      { unit_path: "가상 단원 다른 곳", keywords: [{ term: "다른 단원 칸", star: true }] },
      { unit_path: ["가상 단원"], keywords: [{ term: "배열 경로 칸" }] },
      { unit_path: null, keywords: "배열 아님" },
      "칸 아님",
    ],
  };
  const draftBody = { keywords: [{ term: "초안 키워드 1", star: true }, { term: "초안 키워드 2", star: false }] };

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
    units = data!.map((u) => ({ id: u.id, parentId: null, no: u.no, title: `가상 단원 ${u.no} ${tag}`, sort: u.no ?? 0 }));
    const { error: e2 } = await admin.schema("curriculum").from("summaries").insert([
      { subject_id: subject, unit_id: null, body: { conclusion: "지어낸 결론", keywords: [{ term: "과목 맨 위", star: true }] }, status: "published" },
      { subject_id: subject, unit_id: A, body: tricky, status: "published" },
      { subject_id: subject, unit_id: B, body: draftBody, status: "draft" },
    ]);
    if (e2) throw e2;
    member = await userDb(`summary-counts-member-${tag}@example.com`);
    outsider = await userDb(`summary-counts-outsider-${tag}@example.com`);
    boss = await userDb(`summary-counts-admin-${tag}@example.com`, undefined, { admin: true });
    const { error: e3 } = await admin.schema("access").from("subject_members").insert({ subject_id: subject, user_id: member.id });
    if (e3) throw e3;
  });

  const byUnit = (rows: { unitId: string | null; status: string; keywords: number; starred: number }[]) =>
    Object.fromEntries(rows.map((r) => [r.unitId ?? "subject", { status: r.status, keywords: r.keywords, starred: r.starred }]));

  it("DB 가 센 수가 앱의 countSummaryBody 와 같다 (게스트 경로와 같은 규칙)", async () => {
    const rows = await summaryRepo(boss.db).listCounts(subject);
    expect(byUnit(rows)[A]).toEqual({ status: "published", ...countSummaryBody(tricky) });
    expect(countSummaryBody(tricky)).toEqual({ keywords: 7, starred: 4 });
    expect(byUnit(rows).subject).toEqual({ status: "published", keywords: 1, starred: 1 });
  });

  it("학습자는 게시 행의 수만 (초안 단원 B 없음), 편집자(관리자)는 초안 수도", async () => {
    const mine = byUnit(await summaryRepo(member.db).listCounts(subject));
    expect(Object.keys(mine).sort()).toEqual(["subject", A].sort());
    const all = byUnit(await summaryRepo(boss.db).listCounts(subject));
    expect(Object.keys(all).sort()).toEqual(["subject", A, B].sort());
    expect(all[B]).toEqual({ status: "draft", keywords: 2, starred: 1 });
  });

  it("제한 과목 비회원은 0행", async () => {
    expect(await summaryRepo(outsider.db).listCounts(subject)).toEqual([]);
  });

  it("use case: 학습자 목차는 A 에 수, 초안 B·요약 없는 C 는 흐린 칸에 수 없음. 관리자는 B 에도 초안 수", async () => {
    const none = new Set<string>();
    const mine = await getSummaryMap(makeCurriculumDeps(member.db, asUser(member)), { subjectId: subject, units, hidden: none });
    if (!mine.ok) throw new Error(mine.error);
    expect(mine.data.stops.map((s) => [s.id, s.enabled, s.counts])).toEqual([
      [A, true, { keywords: 7, starred: 4 }],
      [B, false, null],
      [C, false, null],
    ]);
    const all = await getSummaryMap(makeCurriculumDeps(boss.db, asUser(boss, true)), { subjectId: subject, units, hidden: none });
    if (!all.ok) throw new Error(all.error);
    expect(all.data.stops.map((s) => [s.id, s.draft, s.counts])).toEqual([
      [A, false, { keywords: 7, starred: 4 }],
      [B, true, { keywords: 2, starred: 1 }],
      [C, false, null],
    ]);
  });
});
