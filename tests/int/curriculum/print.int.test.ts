import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getGuestSummaryView, getLessonPrintView, getSummaryView } from "@/contexts/curriculum";
import { makeImageDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 인쇄 화면의 읽기 (학습 모드 18/19): 읽기 권한 없는 요청은 아무것도 못 받고, 초안은 학습자에게 없다. 문장은 전부 지어낸 것 */
describe("레슨·요약 인쇄 읽기", () => {
  const admin = serviceDb();
  const cur = () => admin.schema("curriculum");
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  type U = Awaited<ReturnType<typeof userDb>>;
  const asUser = (u: U, isAdmin = false): CurrentUser => ({ id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null });
  const deps = (u: U, isAdmin = false) => makeImageDeps(u.db, asUser(u, isAdmin));

  let subject: string;
  let member: U;
  let outsider: U;
  let boss: U;
  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    subject = s.id;
    const { data: units, error } = await admin.schema("catalog").from("units").insert([{ subject_id: subject, title: `단원 가 ${tag}` }, { subject_id: subject, title: `단원 나 ${tag}` }]).select("id");
    if (error) throw error;
    const { error: e2 } = await cur().from("lessons").insert([
      { subject_id: subject, unit_id: units![0].id, title: `게시 레슨 ${tag}`, status: "published", body_md: "## 쪽\n지어낸 본문" },
      { subject_id: subject, unit_id: units![1].id, title: `초안 레슨 ${tag}`, status: "draft", body_md: "## 쪽\n지어낸 초안" },
    ]);
    if (e2) throw e2;
    await cur().from("summaries").insert([{ subject_id: subject, body: { conclusion: "지어낸 결론" }, status: "published" }]);
    member = await userDb(`print-member-${tag}@example.com`);
    outsider = await userDb(`print-outsider-${tag}@example.com`);
    boss = await userDb(`print-admin-${tag}@example.com`, undefined, { admin: true });
    await admin.schema("access").from("subject_members").insert({ subject_id: subject, user_id: member.id });
  });

  it("멤버: 게시 레슨만 (초안 없음)", async () => {
    const r = await getLessonPrintView(deps(member), { subjectId: subject, units: [] });
    expect(r.ok && r.data.lessons.map((l) => l.title)).toEqual([`게시 레슨 ${tag}`]);
    expect(r.ok && r.data.hasDraft).toBe(false);
  });
  it("관리자(편집자): 초안도, 초안 표시와 함께", async () => {
    const r = await getLessonPrintView(deps(boss, true), { subjectId: subject, units: [] });
    expect(r.ok && r.data.lessons.map((l) => l.status).sort()).toEqual(["draft", "published"]);
    expect(r.ok && r.data.hasDraft).toBe(true);
  });
  it("권한 없는 사용자: 레슨도 요약도 한 줄도 못 받는다 (화면은 과목을 못 읽으므로 404)", async () => {
    const r = await getLessonPrintView(deps(outsider), { subjectId: subject, units: [] });
    expect(r.ok && r.data.lessons).toEqual([]);
    const s = await getSummaryView(deps(outsider), { subjectId: subject, units: [] });
    expect(s.ok && s.data).toMatchObject({ conclusion: null, sections: [] });
  });
  it("게스트(anon)용 요약 함수도 제한 과목은 비어 있다", async () => {
    const g = await getGuestSummaryView(deps(outsider), { subjectId: subject, units: [] });
    expect(g.ok && g.data).toMatchObject({ conclusion: null, sections: [] });
  });
});
