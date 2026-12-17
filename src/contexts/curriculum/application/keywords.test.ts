import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import { importKeywords } from "./keywords";
import { fakeContentDeps, learner, OTHER_SUBJECT, SUBJECT } from "./fakes.test-util";

// 단원별 행 (u-b = "1장 > 가 절"): 알 수 없는 키·wrap_up 이 들어 있다
const unitRow: KeywordSummary = {
  id: "y-b", subjectId: SUBJECT, unitId: "u-b", trackId: null, status: "draft", updatedAt: "2026-12-01T00:00:00+00:00",
  body: { keywords: [{ term: "옛1", desc: "", star: false, source: null }, { term: "옛2", desc: "", star: false, source: null }], wrap_up: "가 마무리", extra: { a: 1 } },
};
// 과목 행: 결론·마무리와 "나 절" 항목이 들어 있다
const subjectRow: KeywordSummary = {
  id: "y-s", subjectId: SUBJECT, unitId: null, trackId: null, status: "published", updatedAt: "2026-12-02T00:00:00+00:00",
  body: { conclusion: "과목 결론", wrap_up: "과목 마무리", units: [{ unit_path: ["1장", "나 절"], keywords: [{ term: "나", desc: "", star: false, source: null }], wrap_up: null }] },
};
const doc = (path: string, ...terms: string[]) => ({ unit_path: path, keywords: terms.map((term) => ({ term, desc: "뜻" })) });
const run = (deps: ReturnType<typeof fakeContentDeps>["deps"], documents: { text?: string; content?: unknown }[], mode: "check" | "commit" = "commit") => importKeywords(deps, { mode, subjectId: SUBJECT, documents });

describe("kind=keywords 단원별 행 저장", () => {
  it("없는 단원은 새 행(status 기본 published, body {keywords, wrap_up}), 과목 행은 건드리지 않는다", async () => {
    const f = fakeContentDeps(learner, { summaries: [subjectRow] });
    const r = await run(f.deps, [{ content: doc("1장 > 가 절", "새 가") }, { content: { ...doc("1장", "새 장"), status: "draft" } }]);
    expect(r).toMatchObject({ ok: true, data: { action: "create", units: [{ action: "create", before: 0, after: 1 }, { action: "create" }] } });
    expect(f.unitSaves).toHaveLength(1);
    expect(f.unitSaves[0].rows).toEqual([
      { unitId: "u-b", expectedUpdatedAt: null, status: "published", body: { keywords: [{ term: "새 가", desc: "뜻", star: false, source: null }], wrap_up: null } },
      { unitId: "u-a", expectedUpdatedAt: null, status: "draft", body: { keywords: [{ term: "새 장", desc: "뜻", star: false, source: null }], wrap_up: null } },
    ]);
  });
  it("있는 행은 keywords 만 교체하고 wrap_up(보내지 않으면)·알 수 없는 키·기존 status 를 보존한다", async () => {
    const f = fakeContentDeps(learner, { summaries: [unitRow] });
    const rowOf = () => f.unitSaves.at(-1)!.rows[0];
    const r = await run(f.deps, [{ content: { ...doc("1장 > 가 절", "새"), status: "published" } }]);
    expect(r).toMatchObject({ ok: true, data: { action: "update", units: [{ action: "replace", before: 2, after: 1 }], warnings: [expect.stringContaining("status 를 바꾸지 않았습니다")] } });
    expect(rowOf()).toMatchObject({ expectedUpdatedAt: unitRow.updatedAt, status: "draft", body: { wrap_up: "가 마무리", extra: { a: 1 }, keywords: [{ term: "새" }] } });
    await run(f.deps, [{ content: { ...doc("1장 > 가 절", "새"), wrap_up: "바뀜" } }]);
    expect(rowOf().body).toMatchObject({ wrap_up: "바뀜", extra: { a: 1 } });
    await run(f.deps, [{ content: { ...doc("1장 > 가 절", "새"), wrap_up: null } }]);
    expect(rowOf().body).toMatchObject({ wrap_up: null, extra: { a: 1 } });
  });
  it("MD 의 빈 '### 마무리' 는 마무리를 지운다, 절이 없으면 유지", async () => {
    const f = fakeContentDeps(learner, { summaries: [unitRow] });
    await run(f.deps, [{ text: "## 1장 > 가 절\n- 말 — 뜻\n\n### 마무리\n" }]);
    expect(f.unitSaves.at(-1)!.rows[0].body).toMatchObject({ wrap_up: null });
    await run(f.deps, [{ text: "## 1장 > 가 절\n- 말 — 뜻\n" }]);
    expect(f.unitSaves.at(-1)!.rows[0].body).toMatchObject({ wrap_up: "가 마무리" });
  });
  it("별 2단계(level)와 굵은 키워드(줄표 포함)를 읽어 저장한다", async () => {
    const f = fakeContentDeps(learner);
    await run(f.deps, [{ text: "## 1장 > 가 절\n- ★★ **가 — 나** — 설명\n- ★ 보통\n" }, { content: { unit_path: "1장 > 나 절", keywords: [{ term: "x", level: 2 }] } }]);
    const [a, b] = f.unitSaves[0].rows;
    expect(a.body.keywords).toEqual([{ term: "가 — 나", desc: "설명", star: true, source: null, level: 2 }, { term: "보통", desc: "", star: true, source: null }]);
    expect(b.body.keywords).toEqual([{ term: "x", desc: "", star: true, source: null, level: 2 }]);
  });
  it("과목 행 안에 같은 단원이 있으면 거부하고 이유를 알린다 (저장 0)", async () => {
    const f = fakeContentDeps(learner, { summaries: [subjectRow] });
    const r = await run(f.deps, [{ content: doc("1장 > 가 절", "새") }, { content: doc("1장 > 나 절", "겹침") }]);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("과목 요약") });
    expect(f.unitSaves).toHaveLength(0);
  });
  it("check 는 저장하지 않는다", async () => {
    const f = fakeContentDeps(learner, { summaries: [unitRow] });
    expect(await run(f.deps, [{ content: doc("1장 > 가 절", "a", "b") }], "check")).toMatchObject({ ok: true, data: { units: [{ action: "replace", before: 2, after: 2 }] } });
    expect(f.unitSaves).toHaveLength(0);
  });
  it("같은 단원 두 번·키워드 빈 단원·결론 포함·없는 단원·배열 비문자열은 거부하고 저장 0 (하나라도 틀리면 전부)", async () => {
    const f = fakeContentDeps(learner, { summaries: [unitRow] });
    const bad = [
      [{ content: doc("1장 > 가 절", "a") }, { content: doc("1장 > 가 절", "b") }],
      [{ content: { unit_path: "1장 > 가 절", keywords: [] } }],
      [{ content: { unit_path: "1장 > 가 절", keywords: [], wrap_up: "마무리만" } }],
      [{ text: "# 결론\n바꾸기\n\n## 1장 > 가 절\n- 말 — 뜻\n" }],
      [{ content: doc("없는 > 단원", "a") }],
      [{ content: { unit_path: ["1장", 123], keywords: [{ term: "a" }] } }],
      [{ content: { unit_path: [], keywords: [{ term: "a" }] } }],
      [{ content: doc("1장 > 가 절", "a") }, { content: { unit_path: "1장 > 나 절", keywords: [] } }],
    ];
    for (const docs of bad) expect((await run(f.deps, docs)).ok, JSON.stringify(docs)).toBe(false);
    expect(f.unitSaves).toHaveLength(0);
  });
  it("conflict 는 다시 check 하라는 오류, 권한 없음은 forbidden", async () => {
    const c = fakeContentDeps(learner, { summaries: [unitRow], conflictOnSave: true });
    expect(await run(c.deps, [{ content: doc("1장 > 가 절", "a") }])).toMatchObject({ ok: false, code: "conflict", error: expect.stringContaining("다시 check") });
    const n = fakeContentDeps(learner, { editable: [OTHER_SUBJECT] });
    expect(await run(n.deps, [{ content: doc("1장 > 가 절", "a") }])).toMatchObject({ ok: false, code: "forbidden" });
    expect(n.unitSaves).toHaveLength(0);
  });
  it("크기는 단원 행마다 200KB: 합이 200KB 를 넘어도 행마다 작으면 저장, 한 행이 넘으면 전부 거부", async () => {
    const f = fakeContentDeps(learner);
    const kws = (n: number, size: number) => Array.from({ length: n }, (_, i) => ({ term: `k${i}`, desc: "가".repeat(size) }));
    const big = (path: string, n: number) => ({ content: { unit_path: path, keywords: kws(n, 1500) } });
    expect((await run(f.deps, [big("1장 > 가 절", 30), big("1장 > 나 절", 30)])).ok).toBe(true);
    expect(f.unitSaves[0].rows).toHaveLength(2);
    const g = fakeContentDeps(learner);
    // 문서는 200KB 미만이지만 star·source 가 채워지고 jsonb 공백이 붙으면 행이 200KB 를 넘는다
    const tooBig = { content: { unit_path: "1장 > 가 절", keywords: kws(45, 1500) } };
    const r = await run(g.deps, [tooBig, big("1장 > 나 절", 3)]);
    expect(r.ok === false ? r.error : "").toMatch(/단원 "1장 > 가 절" 의 요약이 200KB 를 넘습니다\(지금 \d+KB\)/);
    expect(g.unitSaves).toHaveLength(0);
  });
  it("문서마다 트랙이 다르면 거부, 문서의 과목 id 를 쓴다", async () => {
    const f = fakeContentDeps(learner);
    expect(await run(f.deps, [{ content: { ...doc("1장 > 가 절", "a"), track: "초급" } }, { content: doc("1장 > 나 절", "b") }])).toMatchObject({ ok: false, error: expect.stringContaining("트랙이 다릅니다") });
    expect((await importKeywords(f.deps, { mode: "check", subjectId: null, documents: [{ content: { subject_id: SUBJECT, ...doc("1장 > 가 절", "a") } }] })).ok).toBe(true);
    expect(f.unitSaves).toHaveLength(0);
  });
});
