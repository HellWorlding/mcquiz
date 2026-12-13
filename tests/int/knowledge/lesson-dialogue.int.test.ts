import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeCurriculumApi } from "@/contexts/curriculum/server";
import { chat, chatContext, LESSON_DIALOGUE_DENIED, type KnowledgeDeps } from "@/contexts/knowledge";
import { makeKnowledgeDeps } from "@/contexts/knowledge/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 레슨 문답(학습 모드 13/19) 끝단 검증: 실제 조립(makeKnowledgeDeps ← makeCurriculumApi)과 세션 클라이언트(RLS)에서
 * 제한 과목 비멤버·학습자의 초안 요청은 거부되고(기록·사용량 없음), 멤버의 게시 레슨은 본문이 프롬프트에 들어간다.
 * 모델만 가짜(프롬프트를 붙잡는다). 문장은 전부 지어낸 것이다
 */
describe("레슨 문답: 레슨 읽기 권한", () => {
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let published = "";
  let draft = "";
  const prompts: string[] = [];

  const depsFor = async (email: string, opts: { admin?: boolean; member?: boolean } = {}) => {
    const u = await userDb(email, undefined, { admin: opts.admin });
    if (opts.member) {
      const { error } = await serviceDb().schema("access").from("subject_members").insert({ subject_id: subject.id, user_id: u.id });
      if (error) throw error;
    }
    const user: CurrentUser = { id: u.id, email, displayName: null, isAdmin: !!opts.admin, aiLimit: null };
    const catalog = makeCatalogApi(u.db, user);
    const deps: KnowledgeDeps = makeKnowledgeDeps(u.db, user, { catalog, learning: makeLearningApi(u.db, user, { catalog }), curriculum: makeCurriculumApi(u.db, user) });
    deps.chatModel = {
      complete: async ({ system, userContext }) => {
        prompts.push(`${system}\n${userContext}`);
        return "첫 질문입니다";
      },
    };
    return { deps, id: u.id };
  };
  const usageOf = async (userId: string) => (await serviceDb().schema("knowledge").from("ai_usage").select("user_id").eq("user_id", userId)).data?.length ?? 0;
  const logsOf = async (userId: string) => (await serviceDb().schema("knowledge").from("chat_logs").select("id").eq("user_id", userId)).data?.length ?? 0;
  const ask = (lessonId: string) => ({ subjectId: subject.id, questionId: null, lessonId, messages: [{ role: "user" as const, content: "문답 시작" }] });

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    const admin = serviceDb();
    const units = await admin.schema("catalog").from("units").insert([{ subject_id: subject.id, title: `단원 ${tag}` }, { subject_id: subject.id, title: `둘째 ${tag}` }]).select("id");
    if (units.error) throw units.error;
    const cur = admin.schema("curriculum").from("lessons");
    const p = await cur.insert({ subject_id: subject.id, unit_id: units.data[0].id, title: "지어낸 게시 레슨", body_md: "PUBLISHED_BODY 지어낸 내용", status: "published" }).select("id").single();
    const d = await cur.insert({ subject_id: subject.id, unit_id: units.data[1].id, title: "지어낸 초안 레슨", body_md: "DRAFT_BODY 지어낸 내용", status: "draft" }).select("id").single();
    if (p.error) throw p.error;
    if (d.error) throw d.error;
    published = p.data.id;
    draft = d.data.id;
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("제한 과목 비멤버는 게시 레슨도 거부된다 (열기·묻기 모두, 기록·사용량 없음)", async () => {
    const o = await depsFor(`dialogue-outsider-${tag}@test.local`);
    expect(await chatContext(o.deps, subject.id, null, published)).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(await chat(o.deps, ask(published))).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(await usageOf(o.id)).toBe(0);
    expect(await logsOf(o.id)).toBe(0);
  });

  it("멤버(학습자)는 초안 레슨이 거부되고, 게시 레슨은 본문이 프롬프트에 들어가며 사용량 1회", async () => {
    const m = await depsFor(`dialogue-member-${tag}@test.local`, { member: true });
    expect(await chat(m.deps, ask(draft))).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(await usageOf(m.id)).toBe(0);
    const before = prompts.length;
    const r = await chat(m.deps, ask(published));
    expect(r.ok).toBe(true);
    expect(prompts.slice(before).join("\n")).toContain("PUBLISHED_BODY");
    expect(prompts.join("\n")).not.toContain("DRAFT_BODY");
    expect(await usageOf(m.id)).toBe(1);
    expect(await logsOf(m.id)).toBe(1);
  });

  it("관리자는 초안 레슨으로도 문답할 수 있다 (RLS 의 편집자 규칙 그대로)", async () => {
    const a = await depsFor(`dialogue-admin-${tag}@test.local`, { admin: true });
    expect((await chat(a.deps, ask(draft))).ok).toBe(true);
    expect(prompts.at(-1)).toContain("DRAFT_BODY");
  });
});
