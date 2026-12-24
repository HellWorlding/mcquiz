import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tools, type ToolContext } from "@/contexts/integration";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { exportContent, importContent, importKeywords } from "@/contexts/curriculum";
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
    curriculum: { importContent: (i) => importContent(content, i), importKeywords: (i) => importKeywords(content, i), exportContent: (i) => exportContent(content, i) }, appHost: "example.test",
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

  it("include_check: 기본(true)이면 개념 확인 문항이 목록·검색·학습 요약에 들어가고, false 면 빠진다 (D-054)", async () => {
    // 앞 테스트에서 주인이 레슨(개념 확인 3문항)을 넣어 두었다. 일반 문항 하나를 더하고 둘 다 틀린 기록을 남긴다
    const c = ctxFor(owner, false);
    const normalPrompt = `일반 문항 ${tag}`;
    const { data: set, error: setErr } = await admin.schema("catalog").from("question_sets").insert({ subject_id: personal, title: `세트 ${tag}` }).select("id").single();
    if (setErr) throw setErr;
    const { data: nq, error } = await admin.schema("catalog").from("questions").insert({ subject_id: personal, set_id: set.id, kind: "normal", ord: 1, prompt: normalPrompt, correct_choice: 1 }).select("id").single();
    if (error) throw error;
    // 풀이 기록은 고른 ord 가 그 문항의 선지여야 한다 (MA4)
    const ch = await admin.schema("catalog").from("choices").insert([1, 2].map((ord) => ({ question_id: nq!.id, ord, text: `선지 ${ord}`, is_correct: ord === 1 })));
    if (ch.error) throw ch.error;
    const { data: checks } = await admin.schema("catalog").from("questions").select("id, prompt").eq("subject_id", personal).eq("kind", "check");
    expect(checks!.length).toBeGreaterThan(0);
    for (const id of [nq!.id, checks![0].id]) expect((await c.learning.recordAttempt({ questionId: id, selectedOrds: [2], confused: false })).ok).toBe(true);
    const checkPrompt = checks![0].prompt;
    const listed = async (include_check: boolean) => (parse(await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: personal, filter: "weak", include_check }))).questions as { prompt: string }[]).map((q) => q.prompt);
    expect(await listed(false)).toEqual([normalPrompt]);
    expect(await listed(true)).toEqual(expect.arrayContaining([normalPrompt, checkPrompt]));
    // 인자를 안 주면 포함이 기본
    const dflt = (parse(await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: personal, filter: "weak" }))).questions as { prompt: string }[]).map((q) => q.prompt);
    expect(dflt).toEqual(expect.arrayContaining([normalPrompt, checkPrompt]));
    const found = async (include_check: boolean) => parse(await tools.search_questions.run(c, tools.search_questions.inputSchema.parse({ subject_id: personal, query: checkPrompt.slice(0, 30), include_check }))) as unknown[];
    expect(await found(false)).toHaveLength(0);
    expect((await found(true)).length).toBeGreaterThan(0);
    const summary = async (include_check: boolean) => (await tools.get_learning_summary.run(c, tools.get_learning_summary.inputSchema.parse({ subject_id: personal, include_check }))).content[0].text;
    const off = await summary(false);
    expect(off).toContain(normalPrompt);
    expect(off).not.toContain(checkPrompt);
    expect(await summary(true)).toContain(checkPrompt);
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

  it("일부 문서만 저장에 실패하면 실패한 문서만 다시 보내라는 안내가 붙는다", async () => {
    const c = ctxFor(boss, true);
    const doc = lessonMd(restricted, unitTitle);
    let calls = 0;
    const flaky: ToolContext = { ...c, curriculum: { ...c.curriculum, importContent: async (i) => (i.mode === "commit" && ++calls === 2 ? { ok: false, error: "저장소에 연결하지 못했습니다." } : c.curriculum.importContent(i)) } };
    const other = doc.replace(`title: 레슨 ${tag}`, `title: 다른 레슨 ${tag}`);
    const r = await tools.import_content.run(flaky, { kind: "lesson", documents: [doc, other], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(parse(r)).toMatchObject({ saved: 1, failed: 1, note: expect.stringContaining("실패한 문서만") });
  });

  it("문서 31편 또는 한 편 200KB 초과는 거부되고 저장되지 않는다", async () => {
    const c = ctxFor(boss, true);
    const before = await lessonCount(restricted);
    const doc = lessonMd(restricted, unitTitle);
    expect(() => tools.import_content.inputSchema.parse({ kind: "lesson", documents: Array(31).fill(doc) })).toThrow();
    const fat = lessonMd(restricted, unitTitle).replace("본문 하나", "가".repeat(210 * 1024));
    const r = await tools.import_content.run(c, { kind: "lesson", documents: [fat], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("200KB");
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
