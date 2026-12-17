import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import { importKeywords } from "./keywords";
import { fakeContentDeps, learner, OTHER_SUBJECT, SUBJECT } from "./fakes.test-util";

const existing: KeywordSummary = {
  id: "y1", subjectId: SUBJECT, unitId: null, trackId: null, status: "published", updatedAt: "2026-12-01T00:00:00+00:00",
  body: {
    conclusion: "과목 결론", wrap_up: "과목 마무리",
    units: [
      { unit_path: ["1장", "나 절"], keywords: [{ term: "옛 나", desc: "", star: false, source: null }], wrap_up: null },
      { unit_path: ["1장", "가 절"], keywords: [{ term: "옛 가1", desc: "", star: false, source: null }, { term: "옛 가2", desc: "", star: false, source: null }], wrap_up: "가 마무리" },
      { unit_path: ["사라진 장"], keywords: [{ term: "고아", desc: "", star: false, source: null }], wrap_up: null },
    ],
  },
};
const doc = (path: string, ...terms: string[]) => ({ unit_path: path, keywords: terms.map((term) => ({ term, desc: "뜻", star: false, source: null })) });
const run = (deps: ReturnType<typeof fakeContentDeps>["deps"], documents: { text?: string; content?: unknown }[], mode: "check" | "commit" = "commit") => importKeywords(deps, { mode, subjectId: SUBJECT, documents });

describe("kind=keywords 단원 단위 교체", () => {
  it("보낸 단원만 바꾸고 나머지 단원·결론·마무리·status 는 그대로, 순서는 단원 트리 순서", async () => {
    const f = fakeContentDeps(learner, { summaries: [existing] });
    const r = await run(f.deps, [{ content: doc("1장 > 가 절", "새 가") }, { content: doc("1장", "새 장") }]);
    expect(r).toMatchObject({ ok: true, data: { action: "update", units: [{ action: "replace", before: 2, after: 1 }, { action: "create", before: 0, after: 1 }] } });
    const save = f.keywordSaves[0];
    expect(save).toMatchObject({ id: "y1", expectedUpdatedAt: existing.updatedAt });
    expect(save.body).toMatchObject({ conclusion: "과목 결론", wrap_up: "과목 마무리" });
    const units = save.body.units as { unit_path: string[]; keywords: { term: string }[] }[];
    expect(units.map((u) => u.keywords[0].term)).toEqual(["새 장", "새 가", "옛 나", "고아"]);
  });
  it("요약이 없으면 새로 만든다 (draft 는 저장소가 정한다: id null)", async () => {
    const f = fakeContentDeps(learner);
    const r = await run(f.deps, [{ text: "## 1장 > 가 절\n- ★ 말 — 뜻\n" }]);
    expect(r).toMatchObject({ ok: true, data: { action: "create" } });
    expect(f.keywordSaves[0]).toMatchObject({ id: null, expectedUpdatedAt: null });
  });
  it("check 는 저장하지 않고 단원별 create/replace·전후 개수를 알려 준다", async () => {
    const f = fakeContentDeps(learner, { summaries: [existing] });
    const r = await run(f.deps, [{ content: doc("1장 > 나 절", "a", "b") }], "check");
    expect(r).toMatchObject({ ok: true, data: { units: [{ action: "replace", before: 1, after: 2 }] } });
    expect(f.keywordSaves).toHaveLength(0);
  });
  it("같은 단원 두 번·키워드 빈 단원·결론 포함·없는 단원은 거부하고 저장 0", async () => {
    const f = fakeContentDeps(learner, { summaries: [existing] });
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
    expect(f.keywordSaves).toHaveLength(0);
  });
  it("저장 중 바뀌었으면(conflict) 다시 check 하라는 오류", async () => {
    const f = fakeContentDeps(learner, { summaries: [existing], conflictOnSave: true });
    expect(await run(f.deps, [{ content: doc("1장 > 가 절", "a") }])).toMatchObject({ ok: false, code: "conflict", error: expect.stringContaining("다시 check") });
  });
  it("편집 권한이 없는 과목은 거부", async () => {
    const f = fakeContentDeps(learner, { editable: [OTHER_SUBJECT] });
    expect(await run(f.deps, [{ content: doc("1장 > 가 절", "a") }])).toMatchObject({ ok: false, code: "forbidden" });
    expect(f.keywordSaves).toHaveLength(0);
  });
});
