import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import { exportContent, importContent } from "./content";
import { fakeContentDeps, learner, OTHER_SUBJECT, SUBJECT } from "./fakes.test-util";

const CHECK = (n: number) =>
  Array.from({ length: n }, (_, i) => `### ${i + 1}.\n지어낸 질문 ${i + 1}\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n`).join("\n");
const LESSON_MD = (opts: { unit?: string; checks?: number; extra?: string } = {}) =>
  `---\nsubject_id: ${SUBJECT}\nunit_path: ${opts.unit ?? "1장 > 가 절"}\ntitle: 지어낸 레슨\n${opts.extra ?? ""}---\n## 가\n본문 하나\n\n## 나\n본문 둘\n\n## 개념 확인\n\n${CHECK(opts.checks ?? 3)}`;
const SUMMARY_MD = `---\nsubject_id: ${SUBJECT}\n---\n# 결론\n지어낸 결론\n\n## 1장 > 가 절\n- ★ 말 — 뜻\n  > 원문: 인용\n\n## 1장 > 나 절\n- 다른 말 — 다른 뜻\n`;

describe("레슨 반입 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    const { deps } = fakeContentDeps(null);
    expect((await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD() })).ok).toBe(false);
  });

  it("편집 권한이 없는 과목은 문서를 읽기 전에 거부한다 (인자·문서 어느 쪽 subject 든)", async () => {
    const { deps, imported } = fakeContentDeps(learner, { editable: [OTHER_SUBJECT] });
    const byDoc = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD() });
    expect(byDoc.ok).toBe(false);
    const byArg = await importContent(deps, { kind: "lesson", mode: "commit", text: "깨진 문서", subjectId: SUBJECT });
    expect(byArg).toMatchObject({ ok: false, error: expect.stringContaining("권한") });
    expect(imported).toHaveLength(0);
  });

  it("check 는 저장 없이 보고, commit 은 저장한다 (MD)", async () => {
    const { deps, imported } = fakeContentDeps(learner);
    const check = await importContent(deps, { kind: "lesson", mode: "check", text: LESSON_MD() });
    expect(check).toMatchObject({ ok: true, data: { kind: "lesson", action: "create", unitId: "u-b", pages: 2, version: 1, checks: { add: 3 } } });
    expect(imported.at(-1)).toMatchObject({ dryRun: true, unitId: "u-b", trackId: null, status: "published", pageCount: 2 });
    expect(imported.at(-1)!.questions[0]).toMatchObject({ prompt: "지어낸 질문 1", correct_choice: 1 });
    expect(imported.at(-1)!.questions[0].choices.map((c) => c.ord)).toEqual([1, 2, 3, 4]);
    const commit = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD() });
    expect(commit.ok).toBe(true);
    expect(imported.at(-1)!.dryRun).toBe(false);
    const again = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD() });
    expect(again).toMatchObject({ ok: true, data: { action: "update", version: 2 } });
  });

  it("JSON 문서도 같다 (본문·개념 확인 JSON)", async () => {
    const { deps, imported } = fakeContentDeps(learner);
    const doc = {
      subject_id: SUBJECT, unit_path: ["1장", "나 절"], title: "JSON 레슨", body_md: "## 가\n글",
      check_questions: [{ prompt: "질문", choices: ["a", "b", "c", "d"], correct: 2 }],
    };
    const r = await importContent(deps, { kind: "lesson", mode: "commit", content: doc });
    expect(r).toMatchObject({ ok: true, data: { unitId: "u-c" } });
    expect(imported[0].questions[0]).toMatchObject({ prompt: "질문", correct_choice: 2 });
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: JSON.stringify(doc) })).ok).toBe(true);
  });

  it("확인 문항의 정답수 불일치(MD)·두 정답 필드 함께(JSON)는 거부한다 (리뷰 PR #159 I2)", async () => {
    const { deps, imported } = fakeContentDeps(learner);
    const md = LESSON_MD().replace("- [ ] 나\n", "- [x] 나\n> 메타: 정답수 3\n");
    expect(await importContent(deps, { kind: "lesson", mode: "commit", text: md })).toMatchObject({ ok: false, error: expect.stringContaining("정답수 3 와 정답 표시 2개가 다름") });
    const doc = { subject_id: SUBJECT, unit_path: ["1장", "나 절"], title: "JSON 레슨", body_md: "## 가\n글", check_questions: [{ prompt: "질문", choices: ["a", "b", "c", "d"], correct_choice: 1, correct_choices: [1, 3] }] };
    expect(await importContent(deps, { kind: "lesson", mode: "commit", content: doc })).toMatchObject({ ok: false, error: expect.stringContaining("함께 쓸 수 없음") });
    expect(imported).toHaveLength(0);
  });

  it("단원 경로가 없으면 새 단원을 만들지 않고 실패한다", async () => {
    const { deps, imported } = fakeContentDeps(learner);
    const r = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ unit: "1장 > 없는 절" }) });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("찾을 수 없습니다") });
    expect(imported).toHaveLength(0);
  });

  it("없는 트랙 이름은 실패, 있는 트랙은 id 로 넘긴다", async () => {
    const { deps, imported } = fakeContentDeps(learner, { tracks: [{ id: "t1", subjectId: SUBJECT, name: "초급", level: 1, sort: 0 }] });
    expect((await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ extra: "track: 심화\n" }) })).ok).toBe(false);
    const r = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ extra: "track: 초급\n" }) });
    expect(r.ok).toBe(true);
    expect(imported.at(-1)!.trackId).toBe("t1");
  });

  it("대소문자만 다른 트랙이 둘이면 정확히 같은 이름을 고른다", async () => {
    const tracks = [{ id: "t1", subjectId: SUBJECT, name: "Track A", level: 1, sort: 0 }, { id: "t2", subjectId: SUBJECT, name: "track a", level: 2, sort: 1 }];
    const { deps, imported } = fakeContentDeps(learner, { tracks });
    expect((await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ extra: "track: track a\n" }) })).ok).toBe(true);
    expect(imported.at(-1)!.trackId).toBe("t2");
    expect((await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ extra: "track: Track A\n" }) })).ok).toBe(true);
    expect(imported.at(-1)!.trackId).toBe("t1");
    // 정확히 맞는 것이 없고 정규화로 둘이 맞으면 고르지 않는다
    expect((await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD({ extra: "track: TRACK A\n" }) })).ok).toBe(false);
  });

  it("개념 확인 문항 오류는 전부 모아 거부한다 (정답 없음·선지 수)", async () => {
    const { deps, imported } = fakeContentDeps(learner);
    const noAnswer = `---\nsubject_id: ${SUBJECT}\nunit_path: 1장 > 가 절\ntitle: t\n---\n## 가\n글\n## 개념 확인\n### 1.\n질문\n- [ ] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n`;
    const r = await importContent(deps, { kind: "lesson", mode: "check", text: noAnswer });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("정답") });
    const three = noAnswer.replace("- [ ] 다\n- [ ] 라\n", "");
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: three })).ok).toBe(false);
    expect(imported).toHaveLength(0);
  });

  it("개념 확인이 없거나 권장 수가 아니면 경고만", async () => {
    const { deps } = fakeContentDeps(learner);
    const none = `---\nsubject_id: ${SUBJECT}\nunit_path: 1장\ntitle: t\n---\n## 가\n글\n`;
    expect(await importContent(deps, { kind: "lesson", mode: "check", text: none })).toMatchObject({ ok: true, data: { warnings: [expect.stringContaining("수료")] } });
    const one = await importContent(deps, { kind: "lesson", mode: "check", text: LESSON_MD({ checks: 1 }) });
    expect(one.ok && one.data.warnings.some((w) => w.includes("권장"))).toBe(true);
  });

  it("문서 subject_id 와 인자가 다르면 실패, 둘 다 없으면 실패", async () => {
    const { deps } = fakeContentDeps(learner, { editable: [SUBJECT, OTHER_SUBJECT] });
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: LESSON_MD(), subjectId: OTHER_SUBJECT })).ok).toBe(false);
    const noSubject = LESSON_MD().replace(`subject_id: ${SUBJECT}\n`, "");
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: noSubject })).ok).toBe(false);
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: noSubject, subjectId: SUBJECT })).ok).toBe(true);
  });

  it("200KB 를 넘는 문서·잘못된 kind·mode 는 실패", async () => {
    const { deps } = fakeContentDeps(learner);
    expect((await importContent(deps, { kind: "lesson", mode: "check", text: LESSON_MD() + "가".repeat(70_000) })).ok).toBe(false);
    expect((await importContent(deps, { kind: "x" as never, mode: "check", text: "a" })).ok).toBe(false);
    expect((await importContent(deps, { kind: "lesson", mode: "x" as never, text: "a" })).ok).toBe(false);
  });

  it("순환하거나 너무 깊은 JSON 문서는 예외가 아니라 Result 실패", async () => {
    const { deps } = fakeContentDeps(learner);
    const loop: Record<string, unknown> = { subject_id: SUBJECT };
    loop.self = loop;
    expect((await importContent(deps, { kind: "summary", mode: "check", content: loop })).ok).toBe(false);
    expect((await importContent(deps, { kind: "lesson", mode: "check", content: loop })).ok).toBe(false);
  });

  it("권한 거부는 오류 종류(code)가 forbidden, 문서 오류는 아님", async () => {
    const { deps } = fakeContentDeps(learner, { editable: [] });
    expect(await importContent(deps, { kind: "lesson", mode: "check", text: LESSON_MD() })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await exportContent(deps, { kind: "lesson", subjectId: SUBJECT, format: "md" })).toMatchObject({ ok: false, code: "forbidden" });
    const ok = fakeContentDeps(learner).deps;
    expect(await importContent(ok, { kind: "lesson", mode: "check", text: "깨짐" })).not.toHaveProperty("code");
  });

  it("저장소가 던져도 예외 없이 Result 실패", async () => {
    const { deps } = fakeContentDeps(learner);
    deps.content.canEdit = async () => {
      throw new Error("db down");
    };
    const r = await importContent(deps, { kind: "lesson", mode: "commit", text: LESSON_MD() });
    expect(r.ok).toBe(false);
  });
});

describe("요약 반입 use case", () => {
  it("모든 단원 경로를 찾아 정식 경로로 바꿔 저장한다 (요약 화면이 읽는 모양)", async () => {
    const { deps, summarySaves } = fakeContentDeps(learner);
    const r = await importContent(deps, { kind: "summary", mode: "commit", text: SUMMARY_MD });
    expect(r).toMatchObject({ ok: true, data: { kind: "summary", action: "create", keywords: 2, units: [{ unitId: "u-b" }, { unitId: "u-c" }] } });
    expect(summarySaves).toHaveLength(1);
    expect(summarySaves[0]).toMatchObject({ subjectId: SUBJECT, trackId: null, status: "published" });
    expect(summarySaves[0].body).toMatchObject({ conclusion: "지어낸 결론", units: [{ unit_path: ["1장", "가 절"] }, { unit_path: ["1장", "나 절"] }] });
  });
  it("check 는 저장하지 않는다", async () => {
    const { deps, summarySaves } = fakeContentDeps(learner);
    expect((await importContent(deps, { kind: "summary", mode: "check", text: SUMMARY_MD })).ok).toBe(true);
    expect(summarySaves).toHaveLength(0);
  });
  it("없는 단원이 하나라도 있으면 전부 실패하고 아무것도 저장하지 않는다", async () => {
    const { deps, summarySaves } = fakeContentDeps(learner);
    const r = await importContent(deps, { kind: "summary", mode: "commit", text: SUMMARY_MD.replace("나 절", "없는 절") });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("없는 절") });
    expect(summarySaves).toHaveLength(0);
  });
  it("권한이 없으면 거부, 기존 요약 행이 있으면 update 로 보고", async () => {
    expect((await importContent(fakeContentDeps(learner, { editable: [] }).deps, { kind: "summary", mode: "commit", text: SUMMARY_MD })).ok).toBe(false);
    const existing = { id: "y", subjectId: SUBJECT, unitId: null, trackId: null, body: {}, status: "published" as const, updatedAt: "" };
    const { deps } = fakeContentDeps(learner, { summaries: [existing] });
    expect(await importContent(deps, { kind: "summary", mode: "check", text: SUMMARY_MD })).toMatchObject({ ok: true, data: { action: "update" } });
  });
  it("JSON 요약도 받는다", async () => {
    const { deps, summarySaves } = fakeContentDeps(learner);
    const content = { subject_id: SUBJECT, conclusion: "c", units: [{ unit_path: "1장 > 가 절", keywords: [{ term: "t", desc: "d", star: true, source: null }], wrap_up: "w" }] };
    expect((await importContent(deps, { kind: "summary", mode: "commit", content })).ok).toBe(true);
    expect(summarySaves[0].body).toMatchObject({ units: [{ unit_path: ["1장", "가 절"], wrap_up: "w" }] });
  });
});

describe("내보내기 use case", () => {
  const lesson: Lesson = { id: "l1", subjectId: SUBJECT, unitId: "u-b", trackId: null, title: "내 레슨", status: "draft", version: 3, updatedAt: "", bodyMd: "## 가\n글", createdBy: null };
  const check = { lessonId: "l1", ord: 1, question: { prompt: "질문", choices: [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지${o}`, explanation: null })), correct_choice: 2, explanation: null, hint: null, topic: null, difficulty: null, tags: [], format: "markdown" } };

  it("편집 권한이 없으면 거부", async () => {
    const r = await exportContent(fakeContentDeps(learner, { editable: [] }).deps, { kind: "lesson", subjectId: SUBJECT, format: "md" });
    expect(r.ok).toBe(false);
    expect((await exportContent(fakeContentDeps(null).deps, { kind: "lesson", subjectId: SUBJECT, format: "md" })).ok).toBe(false);
  });
  it("레슨 MD 를 내보내 다시 반입해 같은 문서가 된다 (초안 포함)", async () => {
    const { deps, imported } = fakeContentDeps(learner, { lessons: [lesson], checks: [check] });
    const r = await exportContent(deps, { kind: "lesson", subjectId: SUBJECT, format: "md" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.items).toHaveLength(1);
    expect(r.data.items[0]).toMatchObject({ id: "l1", unitPath: ["1장", "가 절"], status: "draft", title: "내 레슨" });
    const back = await importContent(deps, { kind: "lesson", mode: "commit", text: r.data.items[0].content as string });
    expect(back.ok).toBe(true);
    expect(imported[0]).toMatchObject({ unitId: "u-b", title: "내 레슨", status: "draft", bodyMd: "## 가\n글" });
    expect(imported[0].questions[0]).toMatchObject({ prompt: "질문", correct_choice: 2 });
  });
  it("레슨 JSON 도 같다", async () => {
    const { deps, imported } = fakeContentDeps(learner, { lessons: [lesson], checks: [check] });
    const r = await exportContent(deps, { kind: "lesson", subjectId: SUBJECT, format: "json" });
    expect(r.ok && r.data.items[0].content).toMatchObject({ format: "mcquiz-lesson v1", unit_path: ["1장", "가 절"], body_md: "## 가\n글" });
    if (!r.ok) return;
    expect((await importContent(deps, { kind: "lesson", mode: "commit", content: r.data.items[0].content })).ok).toBe(true);
    expect(imported[0].questions).toHaveLength(1);
  });
  it("복수 정답 확인 문항(선지 is_correct): MD 는 정답마다 [x], JSON 은 correct_choices — 다시 반입하면 목록으로 (단일은 옛 모양)", async () => {
    const multi = { lessonId: "l1", ord: 2, question: { ...check.question, prompt: "모두 고르시오", choices: check.question.choices.map((c) => ({ ...c, is_correct: c.ord !== 2 && c.ord !== 4 })), correct_choice: null } };
    const { deps, imported } = fakeContentDeps(learner, { lessons: [lesson], checks: [check, multi] });
    for (const format of ["md", "json"] as const) {
      const r = await exportContent(deps, { kind: "lesson", subjectId: SUBJECT, format });
      if (!r.ok) throw new Error(r.error);
      const content = r.data.items[0].content;
      if (typeof content === "string") expect(content.match(/^- \[x\]/gm)).toHaveLength(3);
      else expect((content.check_questions as Record<string, unknown>[]).map((q) => [q.correct_choice, q.correct_choices, (q.choices as object[])[0]])).toEqual([[2, undefined, check.question.choices[0]], [undefined, [1, 3], check.question.choices[0]]]);
      expect((await importContent(deps, { kind: "lesson", mode: "commit", ...(typeof content === "string" ? { text: content } : { content }) })).ok).toBe(true);
      expect(imported.at(-1)!.questions.map((q) => [q.correct_choice, q.correct_choices])).toEqual([[2, undefined], [undefined, [1, 3]]]);
    }
  });
  it("요약을 내보내 다시 반입한다", async () => {
    const seeded = fakeContentDeps(learner);
    await importContent(seeded.deps, { kind: "summary", mode: "commit", text: SUMMARY_MD });
    const saved = seeded.summarySaves[0];
    const row = { id: "y", subjectId: SUBJECT, unitId: null, trackId: null, body: saved.body, status: "published" as const, updatedAt: "" };
    const { deps, summarySaves } = fakeContentDeps(learner, { summaries: [row] });
    for (const format of ["md", "json"] as const) {
      const r = await exportContent(deps, { kind: "summary", subjectId: SUBJECT, format });
      expect(r.ok && r.data.items).toHaveLength(1);
      if (!r.ok) return;
      const content = r.data.items[0].content;
      const back = await importContent(deps, { kind: "summary", mode: "commit", ...(typeof content === "string" ? { text: content } : { content }) });
      expect(back.ok).toBe(true);
    }
    expect(summarySaves[0].body).toEqual(saved.body);
    expect(summarySaves[1].body).toEqual(saved.body);
  });
  const unitRow = { id: "y-u", subjectId: SUBJECT, unitId: "u-b", trackId: null, body: { keywords: [{ term: "단원별 말", desc: "뜻", star: true, level: 2, source: null }], wrap_up: "단원 마무리" }, status: "published" as const, updatedAt: "" };
  it("단원별 요약 행이 이미 있으면 kind=summary 반입은 check·commit 모두 거부하고 kind=keywords 를 안내한다", async () => {
    const { deps, summarySaves } = fakeContentDeps(learner, { summaries: [unitRow] });
    for (const mode of ["check", "commit"] as const) {
      expect(await importContent(deps, { kind: "summary", mode, text: SUMMARY_MD })).toMatchObject({ ok: false, error: expect.stringContaining("kind=keywords") });
    }
    expect(summarySaves).toHaveLength(0);
  });
  it("요약 내보내기(md·json)는 단원별 행까지 합쳐 한 편으로 나오고 별 단계도 담는다", async () => {
    const subjectRow = { id: "y-s", subjectId: SUBJECT, unitId: null, trackId: null, body: { conclusion: "지어낸 결론", units: [{ unit_path: ["1장", "나 절"], keywords: [{ term: "나 말", desc: "", star: false, source: null }], wrap_up: null }] }, status: "published" as const, updatedAt: "" };
    const { deps } = fakeContentDeps(learner, { summaries: [subjectRow, unitRow] });
    const md = await exportContent(deps, { kind: "summary", subjectId: SUBJECT, format: "md" });
    expect(md.ok && md.data.items).toHaveLength(1);
    const text = md.ok ? String(md.data.items[0].content) : "";
    expect(text).toContain("지어낸 결론");
    expect(text).toContain("- ★★ 단원별 말 — 뜻");
    expect(text).toContain("- 나 말");
    expect(text.indexOf("## 1장 > 가 절")).toBeLessThan(text.indexOf("## 1장 > 나 절"));
    const json = await exportContent(deps, { kind: "summary", subjectId: SUBJECT, format: "json" });
    const units = json.ok ? (json.data.items[0].content as { units: { unit_path: string[]; keywords: { level?: number }[] }[] }).units : [];
    expect(units.map((u) => u.unit_path.join(" > "))).toEqual(["1장 > 가 절", "1장 > 나 절"]);
    expect(units[0].keywords[0].level).toBe(2);
  });
});
