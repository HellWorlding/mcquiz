import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { exportContent, importContent } from "@/contexts/curriculum";
import { makeContentDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 반입·내보내기 use case 를 실제 DB(리포지토리·RLS·반입 함수)로 돌린다 (학습 모드 10/19). 이름·문장은 지어낸 것 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
type U = Awaited<ReturnType<typeof userDb>>;
const asUser = (u: U, isAdmin: boolean): CurrentUser => ({ id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null });
const depsFor = (u: U, isAdmin: boolean) => {
  const user = asUser(u, isAdmin);
  const catalog = makeCatalogApi(u.db, user, { ai: null });
  return makeContentDeps(u.db, user, { listUnits: (s) => catalog.listUnits(s) });
};

const check = (n: number) => Array.from({ length: n }, (_, i) => `### ${i + 1}.\n질문 ${i + 1} ${tag}\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n`).join("\n");

describe("레슨·요약 반입 (use case + DB)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let subject: string;
  let boss: U;
  let outsider: U;
  let owner: U;
  let personal: string;

  const lessonMd = (subjectId: string, unitPath: string, extra = "", checks = 3) =>
    `---\nsubject_id: ${subjectId}\nunit_path: ${unitPath}\ntitle: 레슨 ${tag}\n${extra}---\n## 가\n본문 하나\n\n## 나\n본문 둘\n\n## 개념 확인\n\n${check(checks)}`;

  beforeAll(async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    subject = s.id;
    const { data: a } = await admin.schema("catalog").from("units").insert({ subject_id: subject, title: `총론 ${tag}` }).select("id").single();
    await admin.schema("catalog").from("units").insert({ subject_id: subject, parent_id: a!.id, title: `첫째 절 ${tag}` });
    boss = await userDb(`ca-admin-${tag}@example.com`, undefined, { admin: true });
    outsider = await userDb(`ca-outsider-${tag}@example.com`);
    owner = await userDb(`ca-owner-${tag}@example.com`);
    const { data, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: subject });
    if (error) throw error;
    personal = data;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", personal)));
    await admin.schema("catalog").from("units").insert({ subject_id: personal, title: `내 단원 ${tag}` });
  });

  it("관리자: check 는 쓰지 않고 commit 은 저장한다, 재반입은 version 이 오른다, 단원 경로가 없으면 실패", async () => {
    const doc = lessonMd(subject, `총론 ${tag} > 첫째 절 ${tag}`);
    const dry = await importContent(depsFor(boss, true), { kind: "lesson", mode: "check", text: doc });
    expect(dry).toMatchObject({ ok: true, data: { action: "create", version: 1, pages: 2, checks: { add: 3 } } });
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", subject)).data).toEqual([]);
    const first = await importContent(depsFor(boss, true), { kind: "lesson", mode: "commit", text: doc });
    expect(first).toMatchObject({ ok: true, data: { action: "create", version: 1 } });
    const second = await importContent(depsFor(boss, true), { kind: "lesson", mode: "commit", text: doc });
    expect(second).toMatchObject({ ok: true, data: { action: "update", version: 2, checks: { keep: 3, add: 0 } } });
    const bad = await importContent(depsFor(boss, true), { kind: "lesson", mode: "commit", text: lessonMd(subject, `총론 ${tag} > 없는 절`) });
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining("찾을 수 없습니다") });
    // 단원이 몰래 늘지 않았다
    expect((await admin.schema("catalog").from("units").select("id").eq("subject_id", subject)).data).toHaveLength(2);
  });

  it("복수 정답 확인 문항: MD 반입 → 선지 정답 표시 → MD·JSON 내보내기 → 재반입 keep (리뷰 PR #159 I3)", async () => {
    // 다른 케이스의 "과목 레슨 1개" 가정을 건드리지 않게 따로 과목을 만든다
    const own = await tempSubject("public");
    cleanups.push(own.cleanup);
    const subject = own.id;
    await admin.schema("catalog").from("units").insert({ subject_id: subject, title: `복수 ${tag}` });
    const title = `복수 레슨 ${tag}`;
    const prompts = [`모두 고르시오 ${tag}`, `하나 ${tag}`];
    const md = `---\nsubject_id: ${subject}\nunit_path: 복수 ${tag}\ntitle: ${title}\n---\n## 가\n본문\n\n## 개념 확인\n\n### 1.\n${prompts[0]}\n- [x] 가\n- [ ] 나\n- [x] 다\n- [ ] 라\n\n### 2.\n${prompts[1]}\n- [ ] 가\n- [x] 나\n`;
    const deps = depsFor(boss, true);
    expect(await importContent(deps, { kind: "lesson", mode: "commit", text: md })).toMatchObject({ ok: true, data: { action: "create", checks: { add: 2 } } });
    const { data: rows } = await admin.schema("catalog").from("questions").select("prompt, correct_choice, choices(ord, is_correct)").in("prompt", prompts);
    const stored = prompts.map((p) => rows!.find((r) => r.prompt === p)!).map((r) => [r.correct_choice, r.choices.filter((c) => c.is_correct).map((c) => c.ord).sort()]);
    expect(stored).toEqual([[null, [1, 3]], [2, [2]]]);
    for (const format of ["md", "json"] as const) {
      const r = await exportContent(deps, { kind: "lesson", subjectId: subject, format });
      if (!r.ok) throw new Error(r.error);
      const content = r.data.items.find((i) => i.title === title)!.content;
      if (typeof content === "string") expect(content.match(/^- \[x\]/gm)).toHaveLength(3);
      else expect((content.check_questions as Record<string, unknown>[]).map((q) => q.correct_choices ?? q.correct_choice)).toEqual([[1, 3], 2]);
      const again = await importContent(deps, { kind: "lesson", mode: "commit", ...(typeof content === "string" ? { text: content } : { content }) });
      expect(again).toMatchObject({ ok: true, data: { action: "update", checks: { keep: 2, add: 0 } } });
    }
  });

  it("권한 없는 반입은 거부된다 (로그인 외부인, 로그인 안 함), 아무것도 저장되지 않는다", async () => {
    const doc = lessonMd(subject, `총론 ${tag}`, "", 3);
    const before = (await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", subject)).data!.length;
    for (const mode of ["check", "commit"] as const) {
      expect(await importContent(depsFor(outsider, false), { kind: "lesson", mode, text: doc })).toMatchObject({ ok: false, error: expect.stringContaining("권한이 없습니다") });
      expect(await importContent(depsFor(outsider, false), { kind: "summary", mode, text: `---\nsubject_id: ${subject}\n---\n# 결론\n몰래` })).toMatchObject({ ok: false });
    }
    // 클라이언트 쪽 canEdit 을 건너뛰고 반입 함수를 직접 불러도 거부 (DB 가 정한다)
    const direct = await outsider.db.schema("curriculum").rpc("import_lesson", { p_subject: subject, p_unit: (await admin.schema("catalog").from("units").select("id").eq("subject_id", subject).limit(1).single()).data!.id, p_track: null as unknown as string, p_title: "몰래", p_body_md: "x", p_status: "published", p_page_count: 1, p_questions: [] });
    expect(direct.error?.code).toBe("42501");
    // 관리자 권한을 사칭(isAdmin: true)한 deps 로도 DB 가 막는다
    expect((await importContent(depsFor(outsider, true), { kind: "lesson", mode: "commit", text: doc })).ok).toBe(false);
    const nobody = depsFor(outsider, false);
    nobody.user = null;
    expect((await importContent(nobody, { kind: "lesson", mode: "commit", text: doc })).ok).toBe(false);
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", subject)).data).toHaveLength(before);
    expect((await admin.schema("curriculum").from("summaries").select("id").eq("subject_id", subject)).data).toEqual([]);
  });

  it("개인 과목 주인은 자기 과목에 반입·내보내기 할 수 있고, 관리자는 못 한다", async () => {
    const doc = lessonMd(personal, `내 단원 ${tag}`, "status: draft\n", 3);
    expect(await importContent(depsFor(owner, false), { kind: "lesson", mode: "commit", text: doc })).toMatchObject({ ok: true, data: { status: "draft" } });
    expect((await importContent(depsFor(boss, true), { kind: "lesson", mode: "commit", text: doc })).ok).toBe(false);
    const exp = await exportContent(depsFor(owner, false), { kind: "lesson", subjectId: personal, format: "md" });
    expect(exp.ok && exp.data.items).toHaveLength(1);
    expect(exp.ok && (await exportContent(depsFor(boss, true), { kind: "lesson", subjectId: personal, format: "md" })).ok).toBe(false);
  });

  it("요약 반입 → 요약 화면이 읽는 모양으로 저장 → 내보내기 → 다시 반입(덮어쓰기)", async () => {
    const md = `---\nsubject_id: ${subject}\n---\n# 결론\n지어낸 결론\n\n## 총론 ${tag} > 첫째 절 ${tag}\n- ★ 말 — 뜻\n  > 원문: 인용\n### 마무리\n끝\n`;
    expect(await importContent(depsFor(boss, true), { kind: "summary", mode: "commit", text: md })).toMatchObject({ ok: true, data: { action: "create", keywords: 1 } });
    const row = (await admin.schema("curriculum").from("summaries").select("unit_id, status, body").eq("subject_id", subject).single()).data!;
    expect(row).toMatchObject({ unit_id: null, status: "published", body: { conclusion: "지어낸 결론", units: [{ keywords: [{ term: "말", star: true, source: "인용" }], wrap_up: "끝" }] } });
    expect(await importContent(depsFor(boss, true), { kind: "summary", mode: "commit", text: md })).toMatchObject({ ok: true, data: { action: "update" } });
    expect((await admin.schema("curriculum").from("summaries").select("id").eq("subject_id", subject)).data).toHaveLength(1);
    const exp = await exportContent(depsFor(boss, true), { kind: "summary", subjectId: subject, format: "json" });
    expect(exp.ok && exp.data.items[0].content).toMatchObject({ format: "mcquiz-summary v1", conclusion: "지어낸 결론" });
    if (!exp.ok) return;
    expect((await importContent(depsFor(boss, true), { kind: "summary", mode: "check", content: exp.data.items[0].content })).ok).toBe(true);
    // 외부인은 게시된 요약이어도 내보낼 수 없다
    expect((await exportContent(depsFor(outsider, false), { kind: "summary", subjectId: subject, format: "json" })).ok).toBe(false);
  });

  it("레슨 내보내기(MD)를 그대로 다시 반입하면 같은 레슨 (확인 문항 유지)", async () => {
    const exp = await exportContent(depsFor(boss, true), { kind: "lesson", subjectId: subject, format: "md" });
    expect(exp.ok).toBe(true);
    if (!exp.ok) return;
    expect(exp.data.items).toHaveLength(1);
    const back = await importContent(depsFor(boss, true), { kind: "lesson", mode: "commit", text: exp.data.items[0].content as string });
    expect(back).toMatchObject({ ok: true, data: { action: "update", version: 3, checks: { keep: 3, add: 0, detach: 0, delete: 0 } } });
  });
});
