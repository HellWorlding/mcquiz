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
  it("subject_id 인자가 없으면 문서(JSON·MD)에 적힌 과목을 쓰고, 어디에도 없거나 문서끼리 다르면 거부하고 저장 0", async () => {
    const f = fakeContentDeps(learner, { summaries: [existing] });
    const go = (documents: { text?: string; content?: unknown }[]) => importKeywords(f.deps, { mode: "commit", subjectId: undefined, documents });
    expect(await go([{ content: doc("1장", "a") }])).toMatchObject({ ok: false });
    expect(await go([{ content: { ...doc("1장", "a"), subject_id: SUBJECT } }, { content: { ...doc("1장 > 가 절", "b"), subject_id: OTHER_SUBJECT } }])).toMatchObject({ ok: false });
    expect(f.keywordSaves).toHaveLength(0);
    expect(await go([{ content: { ...doc("1장", "a"), subject_id: SUBJECT } }, { content: doc("1장 > 가 절", "b") }])).toMatchObject({ ok: true, data: { subjectId: SUBJECT } });
    expect(await go([{ text: `---\nsubject_id: ${SUBJECT}\n---\n## 1장\n- 말 — 뜻\n` }])).toMatchObject({ ok: true, data: { subjectId: SUBJECT } });
  });
  it("단원별 행으로 따로 저장된 단원은 check·commit 모두 거부하고(옛 키워드가 함께 보이게 된다), 다른 단원은 된다", async () => {
    const probe = fakeContentDeps(learner, { summaries: [existing] });
    const seen = await run(probe.deps, [{ content: doc("1장 > 가 절", "새") }], "check");
    const unitId = seen.ok ? seen.data.units[0].unitId : "";
    const f = fakeContentDeps(learner, { summaries: [existing, { ...existing, id: "y2", unitId, body: { keywords: [{ term: "따로", desc: "" }] } }] });
    for (const mode of ["check", "commit"] as const) expect(await run(f.deps, [{ content: doc("1장 > 가 절", "새") }], mode)).toMatchObject({ ok: false });
    expect(f.keywordSaves).toHaveLength(0);
    expect(await run(f.deps, [{ content: doc("1장 > 나 절", "새") }])).toMatchObject({ ok: true });
  });
  it("wrap_up 을 보내지 않으면 기존 값과 알 수 없는 키를 유지하고, 보내면 바꾸고, null 이면 지운다", async () => {
    const withExtra: KeywordSummary = { ...existing, body: { ...existing.body, units: [{ unit_path: ["1장", "가 절"], keywords: [], wrap_up: "가 마무리", extra: { a: 1 } }] } };
    const f = fakeContentDeps(learner, { summaries: [withExtra] });
    const unitOf = () => (f.keywordSaves.at(-1)!.body.units as Record<string, unknown>[])[0];
    await run(f.deps, [{ content: doc("1장 > 가 절", "새") }]);
    expect(unitOf()).toMatchObject({ wrap_up: "가 마무리", extra: { a: 1 }, keywords: [{ term: "새" }] });
    await run(f.deps, [{ content: { ...doc("1장 > 가 절", "새"), wrap_up: "바뀐 마무리" } }]);
    expect(unitOf()).toMatchObject({ wrap_up: "바뀐 마무리", extra: { a: 1 } });
    await run(f.deps, [{ content: { ...doc("1장 > 가 절", "새"), wrap_up: null } }]);
    expect(unitOf()).toMatchObject({ wrap_up: null, extra: { a: 1 } });
  });
  it("합친 본문이 200KB 를 넘으면 check·commit 모두 거부하고 저장 0", async () => {
    const f = fakeContentDeps(learner);
    // 문서 한 편은 200KB 미만이지만 합치면 넘는다
    const big = (path: string) => ({ content: { unit_path: path, keywords: Array.from({ length: 30 }, (_, i) => ({ term: `k${i}`, desc: "가".repeat(1500) })) } });
    for (const mode of ["check", "commit"] as const) expect(await run(f.deps, [big("1장 > 가 절"), big("1장 > 나 절")], mode)).toMatchObject({ ok: false, error: expect.stringMatching(/합친 요약이 200KB 를 넘습니다\(지금 \d+KB\)/) });
    expect(f.keywordSaves).toHaveLength(0);
  });
  it("문서의 status 는 무시하고 경고한다 (JSON·MD)", async () => {
    const f = fakeContentDeps(learner);
    const r = await run(f.deps, [{ content: { ...doc("1장 > 가 절", "a"), status: "published" } }, { text: "---\nstatus: published\n---\n## 1장 > 나 절\n- b\n" }], "check");
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.data.warnings.filter((w) => w.includes("status"))).toHaveLength(2);
  });
  it("문서마다 트랙이 다르면 거부", async () => {
    const f = fakeContentDeps(learner);
    const r = await run(f.deps, [{ content: { ...doc("1장 > 가 절", "a"), track: "초급" } }, { content: doc("1장 > 나 절", "b") }]);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("트랙이 다릅니다") });
    expect(f.keywordSaves).toHaveLength(0);
  });
});
