import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { importKeywords } from "@/contexts/curriculum";
import { makeContentDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** kind=keywords: 단원 단위 교체 (토큰 사용자 권한). 이름·문장은 지어낸 것 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const svc = serviceDb();
type U = Awaited<ReturnType<typeof userDb>>;
const depsFor = (u: U, isAdmin: boolean) => {
  const user: CurrentUser = { id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null };
  const catalog = makeCatalogApi(u.db, user, { ai: null });
  return makeContentDeps(u.db, user, { listUnits: (s) => catalog.listUnits(s) });
};
const kw = (path: string, ...terms: string[]) => ({ content: { unit_path: path, keywords: terms.map((term) => ({ term, desc: "뜻" })) } });

describe("MCP kind=keywords", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let subject: string;
  let boss: U;
  let outsider: U;
  const a = `가 단원 ${tag}`;
  const b = `나 단원 ${tag}`;
  const run = (u: U, isAdmin: boolean, documents: { content: unknown }[], mode: "check" | "commit" = "commit") => importKeywords(depsFor(u, isAdmin), { mode, subjectId: subject, documents });
  const row = async () => (await svc.schema("curriculum").from("summaries").select("id, body, status, updated_at").eq("subject_id", subject).is("unit_id", null)).data!;

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    subject = s.id;
    await svc.schema("catalog").from("units").insert([{ subject_id: subject, title: a, sort: 1 }, { subject_id: subject, title: b, sort: 2 }]);
    boss = await userDb(`kw-admin-${tag}@example.com`, undefined, { admin: true });
    outsider = await userDb(`kw-out-${tag}@example.com`);
  });

  it("요약이 없으면 draft 로 만들고, 다른 단원·결론·status 는 보존하며 보낸 단원만 교체한다", async () => {
    expect((await run(boss, true, [kw(a, "옛1", "옛2"), kw(b, "나1")])).ok).toBe(true);
    let rows = await row();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("draft");
    // 결론·게시 상태는 사람이 따로 고쳐 둔 것으로 본다
    await svc.schema("curriculum").from("summaries").update({ status: "published", body: { ...(rows[0].body as object), conclusion: `결론 ${tag}` } }).eq("id", rows[0].id);
    const r = await run(boss, true, [kw(a, "새1")]);
    expect(r).toMatchObject({ ok: true, data: { action: "update", units: [{ action: "replace", before: 2, after: 1 }] } });
    rows = await row();
    const body = rows[0].body as { conclusion: string; units: { unit_path: string[]; keywords: { term: string }[] }[] };
    expect(rows[0].status).toBe("published");
    expect(body.conclusion).toBe(`결론 ${tag}`);
    expect(body.units.map((u) => u.keywords.map((k) => k.term))).toEqual([["새1"], ["나1"]]);
  });

  it("읽은 뒤 다른 저장이 끼면(updated_at 이 달라지면) 덮어쓰지 않고 conflict", async () => {
    const d = depsFor(boss, true);
    const before = (await row())[0];
    await svc.schema("curriculum").from("summaries").update({ status: "draft" }).eq("id", before.id); // 트리거가 updated_at 을 새로 찍는다
    const r = await d.content.saveSummaryBody({ subjectId: subject, trackId: null, id: before.id, expectedUpdatedAt: before.updated_at, body: { units: [] } });
    expect(r).toMatchObject({ ok: false, code: "conflict" });
    expect(((await row())[0].body as { units: unknown[] }).units).toHaveLength(2);
  });

  it("권한 없는 사용자는 check·commit 모두 거부되고 행이 바뀌지 않는다", async () => {
    const snapshot = JSON.stringify((await row())[0].body);
    for (const mode of ["check", "commit"] as const) expect(await run(outsider, false, [kw(a, "몰래")], mode)).toMatchObject({ ok: false, code: "forbidden" });
    expect(JSON.stringify((await row())[0].body)).toBe(snapshot);
  });
});
