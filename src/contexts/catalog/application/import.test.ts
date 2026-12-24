import { describe, expect, it, vi } from "vitest";
import { admin, fakeDeps, unit, user } from "./fakes.test-util";
import { authoringGuide, classifyQuestion, commitImport, importQuestions, previewImport, saveQuestionSet } from "./import";
import { questionIds, questionsByIds, deleteSet } from "./questions";
import { emptyQuestion } from "../domain/import/types";

const subjectA = { id: "s", name: "예시 과목", visibility: "public" as const, createdAt: "", examOnly: false };
const units = [unit("u1", "s", null, 1, "기초"), unit("u9", "s", null, 9, "심화")];
const TEXT = `
[1강] 기초
1. 기초 계획으로 옳은 것은?
1) 가
2) 나
3) 다
4) 라
정답: 2

2. 심화의 종류가 아닌 것은? [9강]
1) a
2) b
3) c
4) d
`;

describe("import use cases", () => {
  it("관리자만 반입", async () => {
    expect((await previewImport(fakeDeps(user).deps, { subjectId: "s", text: TEXT })).ok).toBe(false);
    expect((await importQuestions(fakeDeps(user).deps, { questions: [], mode: "check" })).ok).toBe(false);
  });
  it("previewImport: 텍스트 파싱 → 단원 힌트로 배정 → 미리보기", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const r = await previewImport(f.deps, { subjectId: "s", text: TEXT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.questions.map((q) => q.unitId)).toEqual(["u1", "u9"]);
    expect(r.data.format).toBe("text");
    expect(r.data.questions[1].correct).toEqual([]);
    expect(r.data.suggestedTitle).toMatch(/^붙여넣기/);
  });
  it("previewImport: 입력이 없거나 문항을 못 찾으면 err, 파일은 extractText 로 읽고 정답지 파일은 병합", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    expect((await previewImport(f.deps, { subjectId: "s" })).ok).toBe(false);
    expect((await previewImport(f.deps, { subjectId: "s", text: "아무 문항도 없음" })).ok).toBe(false);
    const enc = (s: string) => new TextEncoder().encode(s);
    const r = await previewImport(f.deps, {
      subjectId: "s",
      files: [
        { name: "샘플_3강.txt", bytes: enc("1. 질문?\n1) 가\n2) 나\n3) 다\n4) 라") },
        { name: "정답.txt", bytes: enc("1. 정답: 3번") },
      ],
    });
    expect(r.ok && r.data.questions[0]).toMatchObject({ correct: [3], unitHint: 3 });
    expect(r.ok && r.data.sourceFilename).toBe("샘플_3강.txt");
    expect(r.ok && r.data.suggestedTitle).toBe("샘플_3강");
  });
  it("previewImport: manual 모드는 모두 지정 단원으로, auto+상위 단원은 후보를 제한", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units: [...units, unit("u1a", "s", "u1", null, "소단원", 1)] });
    f.classifyScores.set("s", [{ unitId: "u9", score: 5 }, { unitId: "u1a", score: 1 }]);
    const noHint = "1. 아무 질문?\n1) 가\n2) 나\n3) 다\n4) 라\n정답: 1";
    const m = await previewImport(f.deps, { subjectId: "s", text: noHint, assignMode: "manual", targetUnitId: "u9" });
    expect(m.ok && m.data.questions[0]).toMatchObject({ unitId: "u9", unitConfidence: 1 });
    const a = await previewImport(f.deps, { subjectId: "s", text: noHint, assignMode: "auto", targetUnitId: "u1" });
    expect(a.ok && a.data.questions[0].unitId).toBe("u1a");
  });
  it("previewImport: 파일의 subject/unit_path 는 그 과목으로 보내고 없는 과목·단원을 만든다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const json = JSON.stringify({ subject: "토익", unit_path: ["콜로케이션", "파트3"], questions: [{ prompt: "make a ___", correct_choice: 1, choices: ["a", "b", "c", "d"] }] });
    const r = await previewImport(f.deps, { subjectId: "s", text: json });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const toeic = f.subjects.find((s) => s.name === "TOEIC(English) - Collocation");
    expect(toeic).toBeDefined();
    expect(r.data.subjectOverrides).toEqual({ "TOEIC(English) - Collocation": 1 });
    const part3 = f.units.find((u) => u.subjectId === toeic!.id && u.title === "Part 3");
    expect(part3).toMatchObject({ no: 3, parentId: null });
    expect(r.data.questions[0]).toMatchObject({ subjectId: toeic!.id, unitId: part3!.id, unitConfidence: 1 });
  });
  it("classifyQuestion: 힌트 → 키워드(LOW_CONFIDENCE 이상) → 없으면 후보 1위 유지", async () => {
    const f = fakeDeps(admin, { units });
    const q = { ...emptyQuestion(1), prompt: "기초 계획", choices: [{ text: "가", explanation: null }] };
    f.classifyScores.set("s", [{ unitId: "u1", score: 4 }, { unitId: "u9", score: 1 }]);
    expect(await classifyQuestion(f.deps, "s", units, q)).toMatchObject({ unitId: "u1", method: "keyword" });
    f.classifyScores.set("s", [{ unitId: "u1", score: 1 }, { unitId: "u9", score: 1 }]);
    expect(await classifyQuestion(f.deps, "s", units, q)).toMatchObject({ unitId: "u1", method: "keyword", confidence: 0.1 });
    expect(await classifyQuestion(f.deps, "s", units, { ...q, unitHint: 9 })).toMatchObject({ unitId: "u9", method: "hint", confidence: 1 });
    expect(await classifyQuestion(f.deps, "s", [], q)).toMatchObject({ unitId: null, method: "none" });
  });
  it("classifyQuestion: 상위 단원을 고르면 번호 힌트도 그 하위 단원 안에서만 찾는다", async () => {
    // A(u1) 아래에는 7번이 없고, 바깥 B(u9) 아래에만 7번이 있다
    const tree = [...units, unit("a3", "s", "u1", 3, "A-3"), unit("b7", "s", "u9", 7, "B-7")];
    const f = fakeDeps(admin, { units: tree });
    const q = { ...emptyQuestion(1), prompt: "기초 계획", choices: [{ text: "가", explanation: null }] };
    f.classifyScores.set("s", [{ unitId: "b7", score: 5 }]);
    const r = await classifyQuestion(f.deps, "s", tree, { ...q, unitHint: 7 }, { preferParent: "u1", useAI: false });
    expect(r.unitId).not.toBe("b7");
    expect(r.method).not.toBe("hint");
    // A 아래의 정상적인 번호 힌트는 그대로
    expect(await classifyQuestion(f.deps, "s", tree, { ...q, unitHint: 3 }, { preferParent: "u1" })).toMatchObject({ unitId: "a3", method: "hint" });
    // 상위 단원을 안 고르면 예전처럼 어디서든 찾는다
    expect(await classifyQuestion(f.deps, "s", tree, { ...q, unitHint: 7 })).toMatchObject({ unitId: "b7", method: "hint" });
  });
  it("C7 saveQuestionSet: 번호 없는 새 문항은 반입 목록 위치를 번호(ord)로 저장해 다음 반입에서 다시 찾는다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const mk = (prompt: string) => ({ ...emptyQuestion(null), prompt, key: prompt, unitId: "u1", unitConfidence: 1, unitCandidates: [], correct: [1], choices: [1, 2, 3, 4].map((n) => ({ text: `${prompt}${n}`, explanation: null })) });
    const r1 = await saveQuestionSet(f.deps, { subjectId: "s", title: "t", sourceFilename: "f.txt", createdBy: null, questions: [mk("A")] });
    expect(r1).toMatchObject({ inserted: 1 });
    const r2 = await saveQuestionSet(f.deps, { subjectId: "s", title: "t", sourceFilename: "f.txt", createdBy: null, questions: [mk("A"), mk("B")] });
    expect(r2).toMatchObject({ inserted: 1, updated: 1 });
    expect(f.questions.find((x) => x.prompt === "B")?.ord).toBe(2);
    // B 의 질문문을 고쳐 다시 올리면 같은 파일·같은 번호(2)로 찾아 덮어쓴다
    const r3 = await saveQuestionSet(f.deps, { subjectId: "s", title: "t", sourceFilename: "f.txt", createdBy: null, questions: [mk("A"), mk("B2")] });
    expect(r3).toMatchObject({ inserted: 0, updated: 2 });
    expect(f.questions.filter((x) => x.subjectId === "s")).toHaveLength(2);
  });
  it("C1·C7 commitImport: 검증 실패는 failed 로, 같은 단원·같은 질문은 덮어쓰고 세트는 유지, C5 세트 삭제", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const p = await previewImport(f.deps, { subjectId: "s", text: TEXT });
    if (!p.ok) throw new Error(p.error);
    const bad = { ...p.data.questions[1], key: "bad", prompt: "" };
    const r1 = await commitImport(f.deps, { subjectId: "s", title: "세트1", sourceFilename: null, questions: [...p.data.questions, bad] });
    expect(r1.ok && r1.data).toMatchObject({ inserted: 2, updated: 0, count: 2, failed: [{ index: 2, reason: "질문이 비어 있음" }] });
    const setId = r1.ok ? r1.data.setId : "";
    expect(await questionIds(f.deps, { kind: "set", setId })).toHaveLength(2);
    // 같은 질문을 다시 넣으면 덮어쓰기 (새 세트 없음), 정답이 바뀐 것이 반영
    const again = p.data.questions.map((q) => ({ ...q, correct: [4] }));
    const r2 = await commitImport(f.deps, { subjectId: "s", title: "세트2", sourceFilename: null, questions: again });
    expect(r2.ok && r2.data).toMatchObject({ inserted: 0, updated: 2, setId });
    expect(f.sets).toHaveLength(1);
    const qs = await questionsByIds(f.deps, await questionIds(f.deps, { kind: "set", setId }));
    expect(qs.map((q) => q.correctChoice)).toEqual([4, 4]);
    // 다른 단원이면 새 문항
    const moved = [{ ...p.data.questions[0], unitId: "u9" }];
    const r3 = await commitImport(f.deps, { subjectId: "s", title: "세트3", sourceFilename: null, questions: moved });
    expect(r3.ok && r3.data).toMatchObject({ inserted: 1, updated: 0 });
    expect(f.questions).toHaveLength(3);
    expect((await commitImport(f.deps, { subjectId: "s", title: " ", sourceFilename: null, questions: moved })).ok).toBe(false);
    expect((await commitImport(f.deps, { subjectId: "s", title: "x", sourceFilename: null, questions: [bad] })).ok).toBe(false);
    // C5
    expect(await deleteSet(f.deps, setId)).toEqual({ ok: true, data: undefined });
    expect(f.questions).toHaveLength(1);
  });
  it("commitImport: 같은 파일의 같은 단원·번호는 질문문이 바뀌어도 덮어쓴다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const p = await previewImport(f.deps, { subjectId: "s", text: TEXT });
    if (!p.ok) throw new Error(p.error);
    await commitImport(f.deps, { subjectId: "s", title: "t", sourceFilename: "a.txt", questions: p.data.questions });
    const edited = p.data.questions.map((q) => ({ ...q, prompt: q.prompt + " (수정)" }));
    const r = await commitImport(f.deps, { subjectId: "s", title: "t", sourceFilename: "a.txt", questions: edited });
    expect(r.ok && r.data).toMatchObject({ inserted: 0, updated: 2 });
  });
  it("importQuestions(MCP): check 는 바꾸지 않고 문제·중복을 보고, commit 은 단원을 만들고 저장", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const good = { subject: "예시 과목", unit_path: ["기초"], prompt: "새 질문?", correct_choice: 1, choices: ["a", "b", "c", "d"] };
    const r = await importQuestions(f.deps, {
      mode: "check",
      questions: [
        good,
        { ...good, subject: "없는 과목" },
        { ...good, unit_path: [] },
        { ...good, unit_path: ["새 단원"] },
        { ...good, correct_choice: 9 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.problems).toHaveLength(5);
    expect(r.data.problems[0]).toContain("과목");
    expect(r.data.problems[1]).toContain("unit_path");
    expect(r.data.problems[2]).toContain("새로 만들어집니다");
    expect(r.data.problems[3]).toContain("정답");
    expect(r.data.problems[4]).toContain("범위");
    expect(f.units).toHaveLength(2);
    expect(f.questions).toHaveLength(0);
    const c = await importQuestions(f.deps, { mode: "commit", questions: [good, { ...good, prompt: "둘째?", unit_path: ["심화", "새 소단원"] }], setTitle: "MCP 세트" });
    expect(c.ok && c.data.results).toEqual([{ subject: "예시 과목", inserted: 2, updated: 0 }]);
    expect(f.units.find((u) => u.title === "새 소단원")?.parentId).toBe("u9");
    expect(f.sets[0].title).toBe("MCP 세트");
    // 중복 보고 (같은 과목에 같은 질문문)
    const d = await importQuestions(f.deps, { mode: "check", questions: [good] });
    expect(d.ok && d.data).toMatchObject({ duplicates: ["새 질문?"], duplicates_with_existing: 1 });
    expect(d.ok && d.data.next).toContain("고친 뒤");
  });
  it("M6 importQuestions(MCP) commit: JSON 의 needs_review: true 는 정답이 있어도 검토 필요로 저장, 없으면 false", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    const c = await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, prompt: "표시", needs_review: true }, { ...base, prompt: "표시 없음" }, { ...base, prompt: "false", needs_review: false }] });
    expect(c.ok).toBe(true);
    expect(f.questions.map((q) => [q.prompt, q.needsReview])).toEqual([["표시", true], ["표시 없음", false], ["false", false]]);
  });
  it("C9 importQuestions(MCP) check: 마크다운 경고는 problems 에 싣되 저장은 막지 않는다 · plain 문항은 보지 않는다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    const qs = [
      { ...base, prompt: "| a | b |\n| c | d |" },
      { ...base, prompt: "SELECT * FROM t", format: "plain" },
      { ...base, prompt: "바른 질문", explanation: "```sql\nSELECT 1;" },
    ];
    const r = await importQuestions(f.deps, { mode: "check", questions: qs });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.problems).toEqual([expect.stringMatching(/^#1: 마크다운 질문: 표에 머리 구분선/), expect.stringMatching(/^#3: 마크다운 해설: 코드 울타리/)]);
    expect(r.data.valid).toBe(3);
    expect(r.data.next).toContain("저장을 막지 않습니다");
    const c = await importQuestions(f.deps, { mode: "commit", questions: qs });
    expect(c.ok && c.data.results).toEqual([{ subject: "예시 과목", inserted: 3, updated: 0 }]);
  });
  it("질문문에 공백만 있는 줄이 든 기존 문항(JSON 반입)을 문서로 다시 넣으면 덮어쓴다 (리뷰 PR #159 B1)", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const json = await importQuestions(f.deps, { mode: "commit", questions: [{ subject: "예시 과목", unit_path: ["기초"], prompt: "가\n \n나", correct_choice: 1, choices: ["a", "b"] }] });
    expect(json.ok && json.data.results).toEqual([{ subject: "예시 과목", inserted: 1, updated: 0 }]);
    const doc = await importQuestions(f.deps, { mode: "commit", markdown: "## 기초\n### 1.\n가\n \n나\n\n- [ ] a\n- [x] b\n", subjectId: "s" });
    expect(doc.ok && doc.data.results).toEqual([{ subject: "예시 과목", inserted: 0, updated: 1 }]);
  });
  it("D-023 importQuestions(markdown): subjectId 로 과목, ## 로 단원, 문서 오류는 #번호·줄 번호로 problems", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA, { id: "s2", name: "English", visibility: "public", createdAt: "", examOnly: false }], units });
    const doc = [
      "# 다른 과목 이름은 무시",
      "## 기초",
      "### 1.",
      "질문 하나?",
      "- [x] a",
      "- [ ] b",
      "- [ ] c",
      "- [ ] d",
      "### 2.",
      "체크 둘?",
      "- [x] a",
      "- [x] b",
      "- [ ] c",
      "- [ ] d",
      "> 메타: 정답수 3",
      "### 3.",
      "모두 고르시오",
      ...["- [x] a", "- [ ] b", "- [x] c"],
    ].join("\n");
    const r = await importQuestions(f.deps, { mode: "check", markdown: doc, subjectId: "s" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ received: 3, valid: 2, failed: 1, multi_answer: "복수 정답 1문항(2개 1)" });
    expect(r.data.problems).toEqual([expect.stringMatching(/^#2: 정답수 3 와 정답 표시 2개가 다름/)]);
    const c = await importQuestions(f.deps, { mode: "commit", markdown: doc, subjectId: "s", setTitle: "문서" });
    expect(c.ok && c.data.results).toEqual([{ subject: "예시 과목", inserted: 2, updated: 0 }]);
    expect(f.questions[0]).toMatchObject({ unitId: "u1", prompt: "질문 하나?", correctChoice: 1, format: "markdown", needsReview: false });
    expect(f.questions[1].choices.map((x) => x.isCorrect)).toEqual([true, false, true]);
    // 다시 넣으면 덮어쓰기
    const again = await importQuestions(f.deps, { mode: "commit", markdown: doc, subjectId: "s" });
    expect(again.ok && again.data.results).toEqual([{ subject: "예시 과목", inserted: 0, updated: 2 }]);
    // 묶음 과목(English)이어도 과목 이름을 합치지 않는다
    const e = await importQuestions(f.deps, { mode: "check", markdown: "## Unit 3\n### 1.\nq\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d", subjectId: "s2" });
    expect(e.ok && e.data.problems).toEqual(['#1: 단원 ["Unit 3"] 은 새로 만들어집니다 (기존 단원이면 이름을 글자까지 맞추세요).']);
  });
  it("C10 덮어쓰기는 보낸 열만 바꾼다: JSON 에 키가 없으면 유지, null 이면 지움 · 문서는 메타에 없는 열 유지", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], prompt: "같은 질문", correct_choice: 1, choices: ["a", "b", "c", "d"] };
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, hint: "힌트", topic: "주제", source_page: 7, trap_types: ["reversal"], difficulty: "hard" }] });
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, explanation: "새 해설" }] });
    expect(f.questions[0]).toMatchObject({ hint: "힌트", topic: "주제", sourcePage: 7, trapTypes: ["reversal"], difficulty: "hard", explanation: "새 해설" });
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, hint: null, trap_types: [] }] });
    expect(f.questions[0]).toMatchObject({ hint: null, trapTypes: [], topic: "주제", explanation: null });
    const doc = "## 기초\n### 1.\n같은 질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: 주제 바뀐 주제";
    const r = await importQuestions(f.deps, { mode: "commit", markdown: doc, subjectId: "s" });
    expect(r.ok && r.data.results).toEqual([{ subject: "예시 과목", inserted: 0, updated: 1 }]);
    expect(f.questions[0]).toMatchObject({ topic: "바뀐 주제", sourcePage: 7, difficulty: "hard" });
  });
  it("I3 문서 덮어쓰기: 메타에 format 이 없으면 기존 plain 유지, 새 문항은 markdown", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], prompt: "형식 유지", correct_choice: 1, choices: ["a", "b", "c", "d"] };
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, format: "plain" }] });
    const doc = "## 기초\n### 1.\n형식 유지\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n\n### 2.\n새 문항\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d";
    const r = await importQuestions(f.deps, { mode: "commit", markdown: doc, subjectId: "s" });
    expect(r.ok && r.data.results).toEqual([{ subject: "예시 과목", inserted: 1, updated: 1 }]);
    expect(f.questions.map((q) => [q.prompt, q.format])).toEqual([["형식 유지", "plain"], ["새 문항", "markdown"]]);
  });
  it("S11 questions(JSON) 와 subjectId 를 같이 보내면 problems 에 경고 (과목은 문항의 subject)", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const good = { subject: "예시 과목", unit_path: ["기초"], prompt: "새 질문?", correct_choice: 1, choices: ["a", "b", "c", "d"] };
    const r = await importQuestions(f.deps, { mode: "check", questions: [good], subjectId: "s" });
    expect(r.ok && r.data.problems).toEqual(["subject_id 는 markdown 에서만 쓰입니다 — questions(JSON) 는 문항마다 subject 로 과목을 정합니다 (subject_id 무시)."]);
  });
  it("S6 문서 문항 상한(500)을 넘으면 importQuestions·previewImport 모두 err, AI 로 다시 읽지 않는다", async () => {
    const parseQuestions = vi.fn(async () => null);
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const deps = { ...f.deps, ai: { parseQuestions } as unknown as NonNullable<typeof f.deps.ai> };
    const doc = "## 기초\n" + "###\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n".repeat(501);
    const r = await importQuestions(deps, { mode: "check", markdown: doc, subjectId: "s" });
    expect(r).toEqual({ ok: false, error: "문항이 500개를 넘습니다. 나눠 보내세요. 아무것도 저장하지 않았습니다." });
    const p = await previewImport(deps, { subjectId: "s", text: doc });
    expect(p).toEqual({ ok: false, error: "문항이 500개를 넘습니다. 나눠 보내세요." });
    expect(parseQuestions).not.toHaveBeenCalled();
  });
  it("D-023 importQuestions 입력: questions·markdown 둘 다/둘 다 없음/과목 없음/없는 과목/단원 없음은 거부·문제", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const doc = "### 1.\nq\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d";
    expect((await importQuestions(f.deps, { mode: "check", markdown: doc, questions: [], subjectId: "s" })).ok).toBe(false);
    expect((await importQuestions(f.deps, { mode: "check" })).ok).toBe(false);
    expect((await importQuestions(f.deps, { mode: "check", markdown: doc })).ok).toBe(false);
    expect((await importQuestions(f.deps, { mode: "check", markdown: doc, subjectId: "nope" })).ok).toBe(false);
    expect((await importQuestions(f.deps, { mode: "check", markdown: "문항 없음", subjectId: "s" })).ok).toBe(false);
    const r = await importQuestions(f.deps, { mode: "check", markdown: doc, subjectId: "s" });
    expect(r.ok && r.data.problems).toEqual(["#1: 단원이 없습니다. 문항 위에 `## 단원 > 소단원` 줄을 두세요."]);
  });
  it("2차 리뷰: 과목을 못 찾거나 단원이 없어 건너뛴 문항도 failed 에 센다 (received = valid + failed, 중복은 valid 의 일부)", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, prompt: "이미 있음" }] });
    const qs = [{ ...base, prompt: "좋음" }, { ...base, prompt: "이미 있음" }, { ...base, subject: "없는 과목", prompt: "과목 없음" }, { ...base, unit_path: null, prompt: "단원 없음" }, { ...base, prompt: "정답 없음", correct_choice: null }];
    const r = await importQuestions(f.deps, { mode: "check", questions: qs });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ received: 5, valid: 2, failed: 3, duplicates_with_existing: 1 });
    expect(r.data.received).toBe(r.data.valid + r.data.failed);
    const doc = "### 1.\n단원 없음\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n## 기초\n### 2.\n있음\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d";
    const d = await importQuestions(f.deps, { mode: "check", markdown: doc, subjectId: "s" });
    expect(d.ok && d.data).toMatchObject({ received: 2, valid: 1, failed: 1 });
  });
  it("2차 리뷰: 단원 없는 문항이 기존 문항(같은 질문문)을 덮어쓰면 건너뛰지 않고 기존 단원 유지 · 새 문항이면 문제 · 여러 단원에 있으면 문제", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, prompt: "단원 있던 문항" }, { ...base, prompt: "두 곳" }, { ...base, unit_path: ["심화"], prompt: "두 곳" }] });
    const q4 = (p: string, mark = "x") => `###\n${p}\n- [${mark}] a\n- [ ] b\n- [ ] c\n- [ ] d\n`;
    const doc = "##\n" + q4("단원 있던 문항", " ").replace("- [ ] b", "- [x] b") + q4("새 문항") + q4("두 곳");
    const check = await importQuestions(f.deps, { mode: "check", markdown: doc, subjectId: "s" });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.data).toMatchObject({ received: 3, valid: 1, failed: 2, duplicates_with_existing: 1 });
    expect(check.data.problems).toEqual([
      "#2: 단원이 없습니다. 문항 위에 `## 단원 > 소단원` 줄을 두세요.",
      "#3: 단원이 없고, 같은 질문문의 기존 문항이 여러 단원에 있어 어느 것을 덮어쓸지 정할 수 없습니다. 문항 위에 `## 단원 > 소단원` 줄을 두세요.",
    ]);
    const c = await importQuestions(f.deps, { mode: "commit", markdown: doc, subjectId: "s" });
    expect(c.ok && c.data.results).toEqual([{ subject: "예시 과목", inserted: 0, updated: 1 }]);
    expect(f.questions.find((q) => q.prompt === "단원 있던 문항")).toMatchObject({ unitId: "u1", correctChoice: 2 });
    expect(f.questions).toHaveLength(3);
    // 저장 문항의 단원이 null 이어도 같은 질문문이면 덮어쓴다 (단원 없음 유지)
    f.questions.find((q) => q.prompt === "단원 있던 문항")!.unitId = null;
    const n = await importQuestions(f.deps, { mode: "commit", markdown: q4("단원 있던 문항"), subjectId: "s" });
    expect(n.ok && n.data.results).toEqual([{ subject: "예시 과목", inserted: 0, updated: 1 }]);
    expect(f.questions.find((q) => q.prompt === "단원 있던 문항")).toMatchObject({ unitId: null, correctChoice: 1 });
  });
  it("D-023 previewImport: 붙여 넣은 문서는 자동 감지(형식 markdown), # 과목 은 무시하고 화면에서 고른 과목", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const r = await previewImport(f.deps, { subjectId: "s", text: "# 엉뚱한 과목\n## 심화\n### 3.\n질문\n- [ ] a\n- [x] b\n- [ ] c\n- [ ] d\n> 메타: 난이도 2" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.format).toBe("markdown");
    expect(r.data.subjectOverrides).toEqual({});
    expect(r.data.questions[0]).toMatchObject({ subjectId: "s", no: 3, correct: [2], difficulty: "medium", unitPath: ["심화"] });
  });
  it("C8 반입 format: 지정한 값으로 저장, 없으면 새 문항은 markdown · 덮어쓰기는 기존 값 유지", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, prompt: "가", format: "plain" }, { ...base, prompt: "나" }] });
    expect(f.questions.map((q) => [q.prompt, q.format])).toEqual([["가", "plain"], ["나", "markdown"]]);
    // 다시 반입(같은 단원·같은 질문 → 덮어쓰기): format 이 없으면 plain 이 유지되고, 주면 바뀐다
    await importQuestions(f.deps, { mode: "commit", questions: [{ ...base, prompt: "가" }, { ...base, prompt: "나", format: "plain" }] });
    expect(f.questions.map((q) => [q.prompt, q.format])).toEqual([["가", "plain"], ["나", "plain"]]);
  });
  it("S-10 importQuestions check: 마크다운 경고는 문항당 2줄·전체 20줄, 넘친 것은 \"… 외 N건\" 한 줄", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    // 문항마다 경고 3개 (질문 #, 해설 #, 힌트 #) × 12문항 = 36건 → 문항당 2 → 최대 24 → 전체 20
    const qs = Array.from({ length: 12 }, (_, i) => ({ ...base, prompt: `# 질문 ${i}`, explanation: "# 해설", hint: "# 힌트" }));
    const r = await importQuestions(f.deps, { mode: "check", questions: qs });
    if (!r.ok) throw new Error(r.error);
    const md = r.data.problems.filter((p) => p.includes(": 마크다운 "));
    expect(md).toHaveLength(20);
    expect(md.filter((p) => p.startsWith("#1: "))).toHaveLength(2);
    expect(r.data.problems[r.data.problems.length - 1]).toMatch(/^… 외 16건/);
    expect(r.data.problems).toHaveLength(21);
    expect(r.data.next).toContain("저장을 막지 않습니다");
  });
  it("S-10 상한은 마크다운 경고에만 — 다른 문제는 모두 싣고, 넘친 게 없으면 \"외\" 줄도 없다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const base = { subject: "예시 과목", unit_path: ["기초"], correct_choice: 1, choices: ["a", "b", "c", "d"] };
    const r = await importQuestions(f.deps, { mode: "check", questions: [{ ...base, prompt: "# 가", explanation: "# 나" }, { ...base, subject: "없는 과목", prompt: "다" }] });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.problems.some((p) => p.includes("없는 과목"))).toBe(true);
    expect(r.data.problems.some((p) => p.startsWith("…"))).toBe(false);
  });
  it("S-9 commitImport: 클라이언트가 보낸 format 을 다시 읽는다 — 이상한 값은 err, 대소문자는 정리, 빈 값은 지정 없음", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const p = await previewImport(f.deps, { subjectId: "s", text: TEXT });
    if (!p.ok) throw new Error(p.error);
    const [a, b] = p.data.questions;
    const bad = await commitImport(f.deps, { subjectId: "s", title: "t", sourceFilename: null, questions: [a, { ...b, format: "html" as never }] });
    expect(bad).toEqual({ ok: false, error: expect.stringContaining("#2: 본문 형식(format)은 markdown 또는 plain") });
    expect(f.questions).toHaveLength(0);
    const good = await commitImport(f.deps, { subjectId: "s", title: "t", sourceFilename: null, questions: [{ ...a, format: " PLAIN " as never }, { ...b, format: "" as never }, { ...b, prompt: "셋째", format: "   " as never }] });
    expect(good.ok).toBe(true);
    // 빈 값·공백만인 값은 지정 없음 → 새 문항은 markdown
    expect(f.questions.map((q) => q.format)).toEqual(["plain", "markdown", "markdown"]);
  });
  it("C9 previewImport: 문항별 경고 + 요약 한 줄", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const r = await previewImport(f.deps, { subjectId: "s", json: [{ prompt: "# 머리", correct_choice: 1, choices: ["a", "b", "c", "d"] }, { prompt: "평범", correct_choice: 1, choices: ["a", "b", "c", "d"] }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.questions[0].warnings.some((w) => w.startsWith("마크다운 질문: 줄 머리의 #"))).toBe(true);
    expect(r.data.questions[1].warnings).toEqual([]);
    expect(r.data.warnings.filter((w) => w.startsWith("마크다운 경고"))).toEqual([expect.stringContaining("문항 1개 (#1)")]);
  });
  it("M6 commitImport(화면·CLI): 정답 없음은 needs_review 가 false 여도 검토 필요", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const p = await previewImport(f.deps, { subjectId: "s", text: TEXT });
    if (!p.ok) throw new Error(p.error);
    const qs = p.data.questions.map((q) => ({ ...q, needsReview: false }));
    const r = await commitImport(f.deps, { subjectId: "s", title: "t", sourceFilename: null, questions: qs });
    expect(r.ok).toBe(true);
    expect(f.questions.map((q) => [q.correctChoice, q.needsReview])).toEqual([[2, false], [null, true]]);
  });
  it("M4 saveQuestionSet: 세트 생성·새 문항·덮어쓰기를 applyImport 한 번으로 보낸다 (원자적 쓰기)", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    const mk = (prompt: string) => ({ ...emptyQuestion(null), prompt, key: prompt, unitId: "u1", unitConfidence: 1, unitCandidates: [], correct: [1], choices: [1, 2, 3, 4].map((n) => ({ text: `${prompt}${n}`, explanation: n === 1 ? "정답 해설" : null })) });
    await saveQuestionSet(f.deps, { subjectId: "s", title: "t", sourceFilename: null, createdBy: "service", questions: [mk("A")] });
    const calls: unknown[] = [];
    const real = f.deps.questions.applyImport;
    f.deps.questions.applyImport = async (w) => {
      calls.push(w);
      return real(w);
    };
    const r = await saveQuestionSet(f.deps, { subjectId: "s", title: "t2", sourceFilename: "x.json", createdBy: "service", questions: [mk("A"), mk("B")] });
    expect(r).toMatchObject({ inserted: 1, updated: 1, count: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      subjectId: "s",
      // UUID 가 아닌 created_by(CLI 의 "service")는 null
      set: { id: null, title: "t2", sourceFilename: "x.json", createdBy: null },
      inserts: [{ prompt: "B", ord: 2, needsReview: false, choices: [{ ord: 1, text: "B1", explanation: "정답 해설" }, { ord: 2 }, { ord: 3 }, { ord: 4 }] }],
      updates: [{ id: f.questions[0].id, q: { prompt: "A" } }],
    });
    // 쓰기가 실패하면 아무것도 바뀌지 않고 throw 한다 (가짜도 DB 함수처럼 원자적)
    const before = JSON.stringify(f.questions);
    f.deps.questions.applyImport = async () => {
      throw new Error("boom");
    };
    await expect(saveQuestionSet(f.deps, { subjectId: "s", title: "t3", sourceFilename: null, createdBy: null, questions: [mk("C")] })).rejects.toThrow("boom");
    expect(JSON.stringify(f.questions)).toBe(before);
  });
  it("authoringGuide: 과목을 주면 단원 경로와 예시를 덧붙인다", async () => {
    const f = fakeDeps(admin, { subjects: [subjectA], units });
    expect(await authoringGuide(f.deps)).toContain("# mcquiz 출제 형식 안내");
    const g = await authoringGuide(f.deps, "s");
    expect(g).toContain('["1강 - 기초"]');
    expect(g).not.toContain("실제 문항 예시");
    await importQuestions(f.deps, { mode: "commit", questions: [{ subject: "예시 과목", unit_path: ["기초"], prompt: "q", correct_choice: 1, choices: ["a", "b", "c", "d"] }] });
    expect(await authoringGuide(f.deps, "s")).toContain("실제 문항 예시");
  });
});
