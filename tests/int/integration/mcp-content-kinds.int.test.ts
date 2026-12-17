import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tools, type ToolContext } from "@/contexts/integration";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { makeKnowledgeApi } from "@/contexts/knowledge/server";
import { makeCurriculumApi } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * MCP import_content kind=unit·source (토큰 사용자 권한). 임베딩은 부르지 않는다 (embed 기본 꺼짐).
 * 관리자 판정은 세션 클라이언트 + RLS 이고, 비관리자는 행이 생기지 않아야 한다.
 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const svc = serviceDb();
type U = Awaited<ReturnType<typeof userDb>>;
const ctxFor = (u: U, isAdmin: boolean): ToolContext => {
  const user: CurrentUser = { id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null };
  const catalog = makeCatalogApi(u.db, user, { ai: null });
  const learning = makeLearningApi(u.db, user, { catalog });
  return {
    user, access: {} as ToolContext["access"], catalog, learning,
    knowledge: makeKnowledgeApi(u.db, user, { catalog, learning, curriculum: makeCurriculumApi(u.db, user) }),
    curriculum: {} as ToolContext["curriculum"], appHost: "example.test",
  };
};
const parse = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);

describe("MCP import_content kind=unit · kind=source", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let subject: string;
  let boss: U;
  let plain: U;
  const unitCount = async () => (await svc.schema("catalog").from("units").select("id").eq("subject_id", subject)).data!.length;
  const sourceRows = async () => (await svc.schema("knowledge").from("sources").select("id, title, content").eq("subject_id", subject)).data!;
  const chunkRows = async () => (await svc.schema("knowledge").from("chunks").select("id, content").eq("subject_id", subject)).data!;
  const run = (u: U, isAdmin: boolean, args: Record<string, unknown>) => tools.import_content.run(ctxFor(u, isAdmin), { subject_id: subject, mode: "commit", ...args } as never);

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    subject = s.id;
    boss = await userDb(`kind-admin-${tag}@example.com`, undefined, { admin: true });
    plain = await userDb(`kind-plain-${tag}@example.com`);
  });

  const paths = [{ unit_path: `상위 ${tag} > 하위 하나` }, `상위 ${tag} > 하위 둘`];

  it("관리자의 kind=unit commit 은 상위·하위 단원을 만들고, 같은 입력을 다시 보내면 단원 수가 그대로다", async () => {
    const first = await run(boss, true, { kind: "unit", documents: paths });
    expect(first.isError, first.content[0].text).toBeUndefined();
    expect(parse(first).created).toBe(3);
    expect(await unitCount()).toBe(3);
    const again = parse(await run(boss, true, { kind: "unit", documents: paths }));
    expect(again.created).toBe(0);
    expect(await unitCount()).toBe(3);
  });

  it("관리자의 kind=source 를 같은 제목으로 두 번 commit 하면 자료 1개, 내용·조각이 새것이다", async () => {
    const doc = (body: string) => `---\ntitle: 원자료 ${tag}\nunit_path: 상위 ${tag} > 하위 하나\n---\n${body}`;
    const a = await run(boss, true, { kind: "source", documents: [doc(`# 첫 판\n\n옛 내용 ${tag}`)] });
    expect(a.isError, a.content[0].text).toBeUndefined();
    const b = parse(await run(boss, true, { kind: "source", documents: [doc(`# 둘째 판\n\n새 내용 ${tag}`)] }));
    expect(b.saved).toBe(1);
    const rows = await sourceRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toContain("새 내용");
    const chunks = await chunkRows();
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.content.includes("새 내용") || !c.content.includes("옛 내용"))).toBe(true);
    expect(chunks.some((c) => c.content.includes("옛 내용"))).toBe(false);
  });

  it("관리자가 아닌 사용자는 둘 다 거부되고 행이 생기지 않는다", async () => {
    const units = await unitCount();
    const sources = (await sourceRows()).length;
    const chunks = (await chunkRows()).length;
    const u = await run(plain, false, { kind: "unit", documents: [`다른 ${tag} > 단원`] });
    const s = await run(plain, false, { kind: "source", documents: [`---\ntitle: 몰래 ${tag}\n---\n본문`] });
    expect([u.isError, s.isError]).toEqual([true, true]);
    // 도구의 관리자 판정을 우회한 것처럼 보내도(토큰은 비관리자) DB 가 막는다
    const forged = await run(plain, true, { kind: "unit", documents: [`위조 ${tag} > 단원`] });
    expect(forged.isError).toBe(true);
    expect(await unitCount()).toBe(units);
    expect((await sourceRows()).length).toBe(sources);
    expect((await chunkRows()).length).toBe(chunks);
  });
});
