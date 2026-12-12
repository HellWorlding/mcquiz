import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tools, type ToolContext } from "@/contexts/integration";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { exportContent, importContent } from "@/contexts/curriculum";
import { makeContentDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * MCP 레슨·요약 반입·내보내기 (학습 모드 17/19). 사용자 토큰 클라이언트(세션 클라이언트와 같은 권한)로만 읽고 쓴다.
 * 비관리자·비주인은 거부되고, 제한 과목은 존재 여부를 흘리지 않는다. 이름·문장은 지어낸 것.
 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
type U = Awaited<ReturnType<typeof userDb>>;
// integration/server 는 server-only 라 vitest 에서 못 부른다 → make-apis 의 toolContext 와 같은 조립을 한다 (사용자 토큰 클라이언트만 쓴다)
const ctxFor = (u: U, isAdmin: boolean): ToolContext => {
  const user: CurrentUser = { id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null };
  const catalog = makeCatalogApi(u.db, user, { ai: null });
  const content = makeContentDeps(u.db, user, { listUnits: (s) => catalog.listUnits(s) });
  return {
    user, access: {} as ToolContext["access"], catalog, learning: makeLearningApi(u.db, user, { catalog }), knowledge: {} as ToolContext["knowledge"],
    curriculum: { importContent: (i) => importContent(content, i), exportContent: (i) => exportContent(content, i) }, appHost: "example.test",
  };
};
const parse = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);

const check = (n: number) => Array.from({ length: n }, (_, i) => `### ${i + 1}.\n질문 ${i + 1} ${tag}\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n`).join("\n");
const lessonMd = (subjectId: string, unitPath: string) => `---\nsubject_id: ${subjectId}\nunit_path: ${unitPath}\ntitle: 레슨 ${tag}\n---\n## 가\n본문 하나\n\n## 나\n본문 둘\n\n## 개념 확인\n\n${check(3)}`;
const summaryMd = (subjectId: string, unitPath: string) => `---\nsubject_id: ${subjectId}\n---\n# 결론\n결론 ${tag}\n## ${unitPath}\n- ★ 용어 — 설명\n`;

describe("MCP import_content · export_content (토큰 사용자 권한)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let restricted: string;
  let boss: U;
  let outsider: U;
  let owner: U;
  let personal: string;
  const unitTitle = `총론 ${tag}`;

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    restricted = s.id;
    await admin.schema("catalog").from("units").insert({ subject_id: restricted, title: unitTitle });
    boss = await userDb(`mc-admin-${tag}@example.com`, undefined, { admin: true });
    outsider = await userDb(`mc-outsider-${tag}@example.com`);
    owner = await userDb(`mc-owner-${tag}@example.com`);
    const base = await tempSubject("public"); cleanups.push(base.cleanup);
    const { data, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
    if (error) throw error;
    personal = data;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", personal)));
    await admin.schema("catalog").from("units").insert({ subject_id: personal, title: `내 단원 ${tag}` });
  });

  const lessonCount = async (subject: string) => (await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", subject)).data!.length;

  it("비관리자·비주인 토큰의 반입은 check·commit 모두 거부되고 아무것도 저장되지 않는다", async () => {
    const c = ctxFor(outsider, false);
    for (const mode of ["check", "commit"] as const) {
      for (const [kind, doc] of [["lesson", lessonMd(restricted, unitTitle)], ["summary", summaryMd(restricted, unitTitle)]] as const) {
        const r = await tools.import_content.run(c, { kind, documents: [doc], mode });
        expect(r.isError).toBe(true);
      }
    }
    // isAdmin 을 사칭해도 DB 가 막는다
    expect((await tools.import_content.run(ctxFor(outsider, true), { kind: "lesson", documents: [lessonMd(restricted, unitTitle)], mode: "commit" })).isError).toBe(true);
    // 인자 subject_id 로 지정해도 같다
    expect((await tools.import_content.run(c, { kind: "lesson", documents: [lessonMd(restricted, unitTitle).replace(`subject_id: ${restricted}\n`, "")], subject_id: restricted, mode: "commit" })).isError).toBe(true);
    expect(await lessonCount(restricted)).toBe(0);
    expect((await admin.schema("curriculum").from("summaries").select("id").eq("subject_id", restricted)).data).toEqual([]);
  });

  it("제한 과목 비멤버의 export 는 거부되고, 없는 과목과 같은 문구라 존재 여부를 흘리지 않는다", async () => {
    const c = ctxFor(outsider, false);
    const real = await tools.export_content.run(c, { kind: "lesson", subject_id: restricted, format: "md", offset: 0 });
    const ghost = await tools.export_content.run(c, { kind: "lesson", subject_id: "99999999-9999-4999-8999-999999999999", format: "md", offset: 0 });
    expect(real.isError).toBe(true);
    expect(ghost.isError).toBe(true);
    expect(real.content[0].text).toBe(ghost.content[0].text);
    expect(real.content[0].text).not.toContain(restricted);
    // 관리자 사칭도 DB 판정으로 빈손
    const faked = await tools.export_content.run(ctxFor(outsider, true), { kind: "summary", subject_id: restricted, format: "json", offset: 0 });
    expect(faked.isError).toBe(true);
  });

  it("개인 과목 주인 토큰: check → commit 성공, export 로 되읽기, 다른 사용자는 못 읽는다", async () => {
    const c = ctxFor(owner, false);
    const doc = lessonMd(personal, `내 단원 ${tag}`);
    const dry = await tools.import_content.run(c, { kind: "lesson", documents: [doc], mode: "check" });
    expect(dry.isError).toBeUndefined();
    expect(parse(dry)).toMatchObject({ saved: 0, results: [{ report: { action: "create", pages: 2, checks: { add: 3 } } }] });
    expect(await lessonCount(personal)).toBe(0);
    const done = await tools.import_content.run(c, { kind: "lesson", documents: [doc], mode: "commit" });
    expect(parse(done)).toMatchObject({ saved: 1, failed: 0 });
    expect(await lessonCount(personal)).toBe(1);
    const sum = await tools.import_content.run(c, { kind: "summary", documents: [summaryMd(personal, `내 단원 ${tag}`)], mode: "commit" });
    expect(parse(sum)).toMatchObject({ saved: 1 });

    const out = parse(await tools.export_content.run(c, { kind: "lesson", subject_id: personal, format: "md", offset: 0 }));
    expect(out).toMatchObject({ total_items: 1, returned: 1, next_offset: null, items: [{ unit_path: [`내 단원 ${tag}`], title: `레슨 ${tag}` }] });
    expect(out.items[0].content).toContain("## 개념 확인");
    const js = parse(await tools.export_content.run(c, { kind: "summary", subject_id: personal, format: "json", offset: 0 }));
    expect(js.items[0].content.conclusion).toBe(`결론 ${tag}`);
    // 내보낸 문서를 그대로 다시 넣으면 갱신(version 2)
    const again = parse(await tools.import_content.run(c, { kind: "lesson", documents: [out.items[0].content], mode: "commit" }));
    expect(again.results[0].report).toMatchObject({ action: "update", version: 2 });

    // 남의 토큰은 이 개인 과목을 읽지도 쓰지도 못한다
    expect((await tools.export_content.run(ctxFor(outsider, false), { kind: "lesson", subject_id: personal, format: "md", offset: 0 })).isError).toBe(true);
    expect((await tools.import_content.run(ctxFor(outsider, false), { kind: "lesson", documents: [doc], mode: "commit" })).isError).toBe(true);
  });

  it("관리자 토큰은 관리 과목에 넣고 꺼낸다 · 같은 호출에서 하나라도 틀리면 아무것도 저장되지 않는다", async () => {
    const c = ctxFor(boss, true);
    const good = lessonMd(restricted, unitTitle);
    const badDoc = lessonMd(restricted, `없는 단원 ${tag}`);
    const r = await tools.import_content.run(c, { kind: "lesson", documents: [good, badDoc], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(await lessonCount(restricted)).toBe(0);
    expect(parse(await tools.import_content.run(c, { kind: "lesson", documents: [good], mode: "commit" })).saved).toBe(1);
    expect(parse(await tools.export_content.run(c, { kind: "lesson", subject_id: restricted, format: "json", offset: 0 })).items).toHaveLength(1);
  });

  it("3MB 를 넘는 반입은 거부된다 (아무것도 저장되지 않는다)", async () => {
    const c = ctxFor(boss, true);
    const before = await lessonCount(restricted);
    const big = "가".repeat(600_000);
    const r = await tools.import_content.run(c, { kind: "summary", documents: [big, big], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("3MB");
    expect(await lessonCount(restricted)).toBe(before);
  });

  it("get_authoring_guide 와 list_subjects 가 새 도구·형식을 알린다", async () => {
    const c = ctxFor(boss, true);
    const guide = (await tools.get_authoring_guide.run(c, {})).content[0].text;
    expect(guide).toContain("mcquiz-lesson v1");
    const info = parse(await tools.list_subjects.run(c, {}));
    expect(info.tool_count).toBe(15);
    expect(info.tool_names).toEqual(expect.arrayContaining(["import_content", "export_content"]));
  });
});
