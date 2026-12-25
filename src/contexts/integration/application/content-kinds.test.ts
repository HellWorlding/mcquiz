import { describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import type { CatalogApi } from "@/contexts/catalog";
import type { KnowledgeApi } from "@/contexts/knowledge";
import { ok } from "@/shared/result";
import { tools, TOOL_LIST, type ToolContext } from "./tools";

const SUBJECT = "11111111-1111-4111-8111-111111111111";
const admin: CurrentUser = { id: "a", email: "a@example.com", displayName: null, isAdmin: true, aiLimit: null };
const user: CurrentUser = { ...admin, isAdmin: false };
const parse = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);

/** 인메모리 가짜: 단원 경로는 Set, 자료는 제목 목록 */
function setup(u: CurrentUser = admin, opts: { titles?: string[]; unitPaths?: string[]; embed?: { total: number; done: number; skipped?: boolean; failed?: string } } = {}) {
  const have = new Set(opts.unitPaths ?? []);
  const ensureUnitPaths = vi.fn(async (_s: string, paths: string[][]) => {
    let created = 0;
    for (const p of paths) for (let i = 1; i <= p.length; i++) {
        const k = p.slice(0, i).join(" > ");
        if (!have.has(k)) {
          have.add(k);
          created++;
        }
      }
    return ok({ created, existing: paths.length - created });
  });
  const planUnitPaths = vi.fn(async (_s: string, paths: string[][]) => {
    const sim = new Set(have);
    return ok(
      paths.map((p) => {
        const missing: string[] = [];
        for (let i = 1; i <= p.length; i++) {
          const k = p.slice(0, i).join(" > ");
          if (!sim.has(k)) {
            sim.add(k);
            missing.push(p[i - 1]);
          }
        }
        return { path: p, unitId: missing.length ? null : `unit:${p.join(">")}`, missing };
      }),
    );
  });
  const registerSource = vi.fn(async (i: { filename: string }) => ok({ filename: i.filename, status: "source" as const, sourceId: `src:${i.filename}`, message: "" }));
  const embedPending = vi.fn(async () => ({ total: opts.embed?.total ?? 3, done: opts.embed?.done ?? 3, skipped: opts.embed?.skipped ?? false, failed: opts.embed?.failed ?? null }));
  const c = {
    user: u,
    catalog: { getSubject: async () => ({ id: SUBJECT }), planUnitPaths, ensureUnitPaths } as unknown as CatalogApi,
    knowledge: { listSources: async () => (opts.titles ?? []).map((title) => ({ title })), registerSource, embedPending } as unknown as KnowledgeApi,
    curriculum: { importContent: vi.fn(), exportContent: vi.fn() },
    learning: {},
    access: {},
    appHost: "example.test",
  } as unknown as ToolContext;
  return { c, have, ensureUnitPaths, registerSource, embedPending };
}
const run = (c: ToolContext, a: Record<string, unknown>) => tools.import_content.run(c, { documents: [], subject_id: SUBJECT, mode: "check", ...a } as never);

describe("import_content 종류 표", () => {
  it("도구는 15개 그대로, 모르는 kind 는 아무것도 하지 않고 지원 목록과 거부", async () => {
    expect(TOOL_LIST).toHaveLength(15);
    const f = setup();
    const r = await run(f.c, { kind: "lecture", documents: ["x"], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("lesson, summary, unit, source, keywords");
    expect(f.ensureUnitPaths).not.toHaveBeenCalled();
    expect(f.registerSource).not.toHaveBeenCalled();
    expect(f.c.curriculum.importContent).not.toHaveBeenCalled();
    // 프로토타입 속성 이름으로 표를 우회할 수 없다
    expect((await run(f.c, { kind: "constructor", documents: ["x"] })).isError).toBe(true);
    const e = await tools.export_content.run(f.c, { kind: "lecture", subject_id: SUBJECT, format: "md", offset: 0 });
    expect(e.isError).toBe(true);
    expect(e.content[0].text).toContain("lesson, summary");
  });
  it.each([[[123]], [["1장", 123, "2절"]], [["1장", " "]], [[]]])("unit_path 배열 %j 는 unit·source 모두 거부하고 저장 0 (조용히 버리지 않는다)", async (unit_path) => {
    const f = setup(admin, { titles: ["자료"], unitPaths: ["1장", "1장 > 2절"] });
    const u = await run(f.c, { kind: "unit", documents: [{ unit_path }], mode: "commit" });
    const s = await run(f.c, { kind: "source", documents: [{ title: "자료", unit_path, body_md: "본문" }], mode: "commit" });
    for (const r of [u, s]) {
      expect(r.isError).toBe(true);
      expect(parse(r as never).problems[0].error).toContain("unit_path");
    }
    expect(f.ensureUnitPaths).not.toHaveBeenCalled();
    expect(f.registerSource).not.toHaveBeenCalled();
  });
  it("export_content 에 unit·source 를 주면 list_units·get_source 를 안내하며 거부", async () => {
    const f = setup();
    const u = await tools.export_content.run(f.c, { kind: "unit", subject_id: SUBJECT, format: "md", offset: 0 });
    const s = await tools.export_content.run(f.c, { kind: "source", subject_id: SUBJECT, format: "md", offset: 0 });
    expect([u.isError, s.isError]).toEqual([true, true]);
    expect(u.content[0].text).toContain("list_units");
    expect(s.content[0].text).toContain("get_source");
    expect(f.c.curriculum.exportContent).not.toHaveBeenCalled();
  });
});

describe("kind=unit", () => {
  const docs = [{ unit_path: "04 컴파일 > 01 컴파일러" }, ["04 컴파일 > 02 링커"][0], { unit_path: ["04 컴파일", "03 로더"] }];
  it("check 는 만들 단원만 알려 주고 저장하지 않는다", async () => {
    const f = setup(admin, { unitPaths: ["04 컴파일"] });
    const r = parse(await run(f.c, { kind: "unit", documents: docs }));
    expect(r.saved).toBe(0);
    expect(r.will_create).toBe(3);
    expect(r.results[0]).toMatchObject({ will_create: ["01 컴파일러"], exists: false });
    expect(f.ensureUnitPaths).not.toHaveBeenCalled();
  });
  it("commit 후 같은 문서를 다시 보내도 결과가 같다 (두 번째는 만들 것이 없다)", async () => {
    const f = setup(admin);
    const first = parse(await run(f.c, { kind: "unit", documents: docs, mode: "commit" }));
    expect(first.created).toBe(4);
    const again = parse(await run(f.c, { kind: "unit", documents: docs, mode: "commit" }));
    expect(again.created).toBe(0);
    expect(again.existing_paths).toBe(3);
    expect(f.have.size).toBe(4);
  });
  it("관리자가 아니면 거부, 문서가 하나라도 틀리면 commit 도 저장 0", async () => {
    const n = setup(user);
    expect((await run(n.c, { kind: "unit", documents: docs, mode: "commit" })).isError).toBe(true);
    expect(n.ensureUnitPaths).not.toHaveBeenCalled();
    const f = setup(admin);
    const r = await run(f.c, { kind: "unit", documents: [docs[0], { unit_path: "" }, { x: 1 }], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(parse(r).problems.map((p: { index: number }) => p.index)).toEqual([2, 3]);
    expect(f.ensureUnitPaths).not.toHaveBeenCalled();
    expect((await run(f.c, { kind: "unit", documents: docs, subject_id: undefined })).isError).toBe(true);
  });
});

describe("kind=source 시간 제한", () => {
  it("중간에 예산을 넘기면 앞 문서만 저장되고 나머지는 registerSource 를 부르지 않는다 (임베딩도 시작하지 않는다)", async () => {
    const f = setup(admin);
    let t = 0;
    f.registerSource.mockImplementation(async (i: { filename: string }) => {
      t += 20_000;
      return ok({ filename: i.filename, status: "source" as const, sourceId: `src:${i.filename}`, message: "" });
    });
    (f.c as unknown as { now: () => number }).now = () => t;
    const doc = (n: string) => `---\ntitle: ${n}\n---\n본문`;
    const r = await run(f.c, { kind: "source", documents: [doc("a"), doc("b"), doc("c")], mode: "commit", embed: true });
    const body = parse(r);
    expect(f.registerSource).toHaveBeenCalledTimes(2);
    expect([body.saved, body.failed]).toEqual([2, 1]);
    expect(body.results[2]).toMatchObject({ ok: false, error: expect.stringContaining("시간 제한으로 건너뜀") });
    expect(f.embedPending).not.toHaveBeenCalled();
    expect(body.remaining_chunks).toBeGreaterThan(0);
  });
});

describe("kind=source", () => {
  const md = (title: string, extra = "", body = "본문입니다.") => `---\ntitle: ${title}\n${extra}---\n${body}`;
  it("check 는 create/replace 를 알려 주고 저장·임베딩을 하지 않는다", async () => {
    const f = setup(admin, { titles: ["옛 제목"], unitPaths: ["04 컴파일"] });
    const r = parse(await run(f.c, { kind: "source", documents: [md("옛 제목", "unit_path: 04 컴파일\n"), md("새 제목")], embed: true }));
    expect(r.results.map((x: { action: string }) => x.action)).toEqual(["replace", "create"]);
    expect(r.results[0].unit_path).toBe("04 컴파일");
    expect(f.registerSource).not.toHaveBeenCalled();
    expect(f.embedPending).not.toHaveBeenCalled();
  });
  it("commit: 임베딩 기본 꺼짐, 단원은 직접 정하고 추정·목차 판별을 끈다", async () => {
    const f = setup(admin, { unitPaths: ["04 컴파일"] });
    const r = parse(await run(f.c, { kind: "source", documents: [md("목차 3", "unit_path: 04 컴파일\nurl: https://example.com/a\n", "차시\t수업명\n1\t기초")], mode: "commit" }));
    expect(r.saved).toBe(1);
    expect(f.embedPending).not.toHaveBeenCalled();
    const call = f.registerSource.mock.calls[0][0] as unknown as { filename: string; unitId: string; exact: boolean; embed: boolean; bytes: Uint8Array };
    expect(call).toMatchObject({ filename: "목차 3.md", unitId: "unit:04 컴파일", exact: true, embed: false });
    expect(new TextDecoder().decode(call.bytes)).toBe("---\nurl: https://example.com/a\n---\n차시\t수업명\n1\t기초");
    expect(f.have.size).toBe(1);
  });
  it("embed=true 면 임베딩하고 남은 조각 수를 적는다", async () => {
    const f = setup(admin, { embed: { total: 5, done: 2 } });
    const r = parse(await run(f.c, { kind: "source", documents: [md("a")], mode: "commit", embed: true }));
    expect(f.embedPending).toHaveBeenCalledTimes(1);
    expect(r.remaining_chunks).toBe(3);
    expect(r.results[0]).toMatchObject({ embedded: 2, remaining_chunks: 3 });
  });
  it("임베딩이 도중에 실패하면 실제로 저장한 조각은 남은 수에서 뺀다", async () => {
    const body = Array.from({ length: 40 }, (_, i) => `${i + 1}문단 ${"가나다라마바사 ".repeat(40)}`).join("\n\n");
    const f = setup(admin, { embed: { total: 0, done: 1, failed: "statement timeout" } });
    const r = parse(await run(f.c, { kind: "source", documents: [md("a", "", body)], mode: "commit", embed: true }));
    const chunks = r.results[0].chunks as number;
    expect(chunks).toBeGreaterThan(1);
    expect(r.results[0]).toMatchObject({ embedded: 1, remaining_chunks: chunks - 1, embed_note: "임베딩 실패: statement timeout" });
    expect(r.remaining_chunks).toBe(chunks - 1);
  });
  it("틀린 문서(제목 없음·없는 단원·겹치는 제목)가 하나라도 있으면 commit 도 저장 0, 관리자 아님은 거부", async () => {
    const f = setup(admin);
    const r = await run(f.c, { kind: "source", documents: [md("ok"), "본문만", md("x", "unit_path: 없는 > 단원\n"), md("ok")], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(parse(r).problems.map((p: { index: number }) => p.index)).toEqual([2, 3, 4]);
    expect(f.registerSource).not.toHaveBeenCalled();
    const n = setup(user);
    expect((await run(n.c, { kind: "source", documents: [md("a")], mode: "commit" })).isError).toBe(true);
    expect(n.registerSource).not.toHaveBeenCalled();
  });
});

describe("kind=keywords 도구 연결", () => {
  const withKeywords = (importKeywords: ToolContext["curriculum"]["importKeywords"]) => {
    const f = setup(user);
    (f.c as { curriculum: unknown }).curriculum = { importKeywords };
    return f;
  };
  it("문서를 합쳐 한 번만 Curriculum 에 넘기고(관리자 여부로 막지 않는다), commit 의 saved 는 단원 수", async () => {
    const importKeywords = vi.fn(async () => ok({ kind: "keywords" as const, mode: "commit" as const, subjectId: SUBJECT, track: null, action: "update" as const, units: [{ unitId: "u1", unitPath: ["a"], action: "replace" as const, before: 2, after: 1 }], warnings: [] }));
    const f = withKeywords(importKeywords);
    const r = parse(await run(f.c, { kind: "keywords", documents: [{ unit_path: "a", keywords: [{ term: "x" }] }, "## b\n- y\n"], mode: "commit" }));
    expect(importKeywords).toHaveBeenCalledTimes(1);
    expect((importKeywords.mock.calls as unknown as [unknown][])[0][0]).toMatchObject({ mode: "commit", subjectId: SUBJECT, documents: [{ content: { unit_path: "a" } }, { text: "## b\n- y\n" }] });
    expect(r).toMatchObject({ saved: 1, units: [{ action: "replace", before: 2, after: 1 }] });
  });
  it("오류·충돌은 저장 0 의 오류 응답", async () => {
    const f = withKeywords(async () => ({ ok: false as const, error: "읽은 뒤 요약이 바뀌었습니다. 다시 check 하세요", code: "conflict" as const }));
    const r = await run(f.c, { kind: "keywords", documents: ["## b\n- y\n"], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(parse(r)).toMatchObject({ saved: 0, conflict: true });
  });
  it("export 는 summary 를 안내하며 거부", async () => {
    const e = await tools.export_content.run(setup().c, { kind: "keywords", subject_id: SUBJECT, format: "md", offset: 0 });
    expect(e.isError).toBe(true);
    expect(e.content[0].text).toContain("summary");
  });
});
