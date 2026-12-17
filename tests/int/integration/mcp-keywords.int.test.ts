import { afterAll, describe, expect, it } from "vitest";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { importKeywords } from "@/contexts/curriculum";
import { makeContentDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** kind=keywords: 단원별 요약 행 저장 (토큰 사용자 권한). 이름·문장은 지어낸 것. 테스트마다 자기 과목을 만들어 서로 의존하지 않는다 */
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
  let n = 0;

  /** 과목 하나와 단원 둘, 관리자·외부인을 각 테스트가 따로 만든다 */
  async function prepare() {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    const i = ++n;
    const a = `가 단원 ${tag} ${i}`;
    const b = `나 단원 ${tag} ${i}`;
    await svc.schema("catalog").from("units").insert([{ subject_id: s.id, title: a, sort: 1 }, { subject_id: s.id, title: b, sort: 2 }]);
    const boss = await userDb(`kw-admin-${tag}@example.com`, undefined, { admin: true });
    const outsider = await userDb(`kw-out-${tag}@example.com`);
    const run = (u: U, isAdmin: boolean, documents: { content?: unknown; text?: string }[], mode: "check" | "commit" = "commit") => importKeywords(depsFor(u, isAdmin), { mode, subjectId: s.id, documents });
    const rows = async () => (await svc.schema("curriculum").from("summaries").select("id, unit_id, track_id, body, status, updated_at").eq("subject_id", s.id)).data!;
    return { subject: s.id, a, b, boss, outsider, run, rows };
  }

  it("단원마다 자기 행을 만들고(기본 트랙 upsert 포함, 한 요청), 다시 보내면 행이 늘지 않고 과목 행·다른 단원·status 를 건드리지 않는다", async () => {
    const t = await prepare();
    expect((await t.run(t.boss, true, [kw(t.a, "옛1", "옛2"), kw(t.b, "나1")])).ok).toBe(true);
    let rows = await t.rows();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.unit_id !== null && r.track_id === null && r.status === "published")).toBe(true);
    // 사람이 따로 고쳐 둔 것: 행의 status·알 수 없는 키·마무리
    const rowA = rows.find((r) => (r.body as { keywords: { term: string }[] }).keywords[0].term === "옛1")!;
    await svc.schema("curriculum").from("summaries").update({ status: "draft", body: { ...(rowA.body as object), wrap_up: "가 마무리", extra: 1 } }).eq("id", rowA.id);
    const r = await t.run(t.boss, true, [kw(t.a, "새1")]);
    expect(r).toMatchObject({ ok: true, data: { units: [{ action: "replace", before: 2, after: 1 }] } });
    rows = await t.rows();
    expect(rows).toHaveLength(2);
    const a2 = rows.find((x) => x.id === rowA.id)!;
    expect(a2.status).toBe("draft");
    expect(a2.body).toMatchObject({ keywords: [{ term: "새1" }], wrap_up: "가 마무리", extra: 1 });
    expect(rows.find((x) => x.id !== rowA.id)!.body).toMatchObject({ keywords: [{ term: "나1" }] });
  });

  it("과목 행(unit_id 없음)에 같은 단원이 이미 있으면 거부하고 아무것도 저장하지 않는다", async () => {
    const t = await prepare();
    await svc.schema("curriculum").from("summaries").insert({ subject_id: t.subject, unit_id: null, status: "published", body: { conclusion: "결론", units: [{ unit_path: [t.b], keywords: [{ term: "겹침" }] }] } });
    const r = await t.run(t.boss, true, [kw(t.a, "새1"), kw(t.b, "새2")]);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("과목 요약") });
    expect((await t.rows()).filter((x) => x.unit_id !== null)).toHaveLength(0);
  });

  it("읽은 뒤 다른 저장이 끼면(updated_at 이 달라지면) 덮어쓰지 않고 conflict, 한 행이라도 충돌이면 모두 저장 안 함", async () => {
    const t = await prepare();
    await t.run(t.boss, true, [kw(t.a, "옛1")]);
    const before = (await t.rows())[0];
    const d = depsFor(t.boss, true);
    const unitId = before.unit_id!;
    await svc.schema("curriculum").from("summaries").update({ status: "draft" }).eq("id", before.id); // 트리거가 updated_at 을 새로 찍는다
    const r = await d.content.saveUnitSummaries({ subjectId: t.subject, trackId: null, rows: [{ unitId, expectedUpdatedAt: before.updated_at, status: "published", body: { keywords: [{ term: "덮어쓰기" }] } }] });
    expect(r).toMatchObject({ ok: false, code: "conflict" });
    expect(((await t.rows())[0].body as { keywords: { term: string }[] }).keywords[0].term).toBe("옛1");
  });

  it("행 하나가 200KB 를 넘으면(jsonb 크기) 거부되어 아무 행도 저장되지 않는다", async () => {
    const t = await prepare();
    const big = { content: { unit_path: t.a, keywords: Array.from({ length: 45 }, (_, i) => ({ term: `k${i}`, desc: "가".repeat(1500) })) } };
    const r = await t.run(t.boss, true, [big, kw(t.b, "작은")]);
    expect(r.ok).toBe(false);
    expect(await t.rows()).toHaveLength(0);
  });

  it("권한 없는 사용자는 check·commit 모두 거부되고 행이 생기지 않는다", async () => {
    const t = await prepare();
    for (const mode of ["check", "commit"] as const) expect(await t.run(t.outsider, false, [kw(t.a, "몰래")], mode)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await t.rows()).toHaveLength(0);
  });
});
