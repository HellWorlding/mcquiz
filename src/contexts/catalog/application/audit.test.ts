import { describe, expect, it } from "vitest";
import { admin, fakeDeps, user } from "./fakes.test-util";
import { auditMarkdown } from "./audit";
import type { Question } from "../domain/types";
import type { MarkdownProbe } from "./ports";

const q = (id: string, subjectId: string, prompt: string, patch: Partial<Question> = {}): Question => ({
  id, subjectId, unitId: null, setId: "set", kind: "normal", lessonId: null, ord: 1, prompt,
  choices: ["가", "나", "다", "라"].map((t, i) => ({ ord: i + 1, text: t, explanation: null })),
  correctChoice: 1, explanation: null, hint: null, topic: null, difficulty: null, trapTypes: [], tags: [], points: null, needsReview: false, unitConfidence: null, sourceQuote: null, sourcePage: null, format: "markdown",
  ...patch,
});
const subjects = [
  { id: "s1", name: "나 과목", visibility: "public" as const, createdAt: "", examOnly: false },
  { id: "s2", name: "가 과목", visibility: "restricted" as const, createdAt: "", examOnly: false },
];
/** 가짜 파서: "*" 가 있으면 깨짐 */
const probe: MarkdownProbe = async (t) => (t.includes("*") ? { changed: true, reasons: ["강조"] } : { changed: false, reasons: [] });

describe("D-022 auditMarkdown", () => {
  it("관리자만", async () => {
    expect((await auditMarkdown(fakeDeps(user).deps, { subjectId: null })).ok).toBe(false);
    expect((await auditMarkdown(fakeDeps(null).deps, { subjectId: null })).ok).toBe(false);
  });

  it("깨짐(probe)·lint 를 자리별로 모으고, plain 문항은 건너뛰고, 과목별로 센다", async () => {
    const f = fakeDeps(admin, {
      subjects,
      questions: [
        q("a", "s1", "2*3*4 는?"), // 깨짐 (+ lint 없음: * 가 짝수)
        q("b", "s1", "| a | b |\n| c | d |"), // lint 만 (구분선 없는 표)
        q("c", "s1", "SELECT * FROM t", { format: "plain" }), // plain: 보지 않음
        q("d", "s2", "평범한 질문", { explanation: "해설 * 하나" }), // 해설: 깨짐 + lint
        q("e", "s2", "평범"),
      ],
    });
    f.deps.markdownProbe = probe;
    const r = await auditMarkdown(f.deps, { subjectId: null });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.probed).toBe(true);
    expect(r.data.brokenQuestionIds.sort()).toEqual(["a", "d"]);
    expect(r.data.subjects.map((s) => [s.subjectName, s.questions, s.plain, s.brokenQuestions, s.lintOnlyQuestions])).toEqual([
      ["가 과목", 2, 0, 1, 0],
      ["나 과목", 3, 1, 1, 1],
    ]);
    const d = r.data.findings.filter((x) => x.questionId === "d");
    expect(d.map((x) => [x.place, x.kind])).toEqual([["해설", "broken"], ["해설", "lint"]]);
    expect(d[0]).toMatchObject({ subjectId: "s2", excerpt: "해설 * 하나", reason: "강조" });
    expect(r.data.findings.some((x) => x.questionId === "c")).toBe(false);
  });

  it("과목 하나만, probe 가 없으면 lint 만 (깨짐 없음)", async () => {
    const f = fakeDeps(admin, { subjects, questions: [q("a", "s1", "# 제목"), q("d", "s2", "# 제목")] });
    const r = await auditMarkdown(f.deps, { subjectId: "s1" });
    expect(r.ok && r.data).toMatchObject({ probed: false, brokenQuestionIds: [], subjects: [{ subjectId: "s1", questions: 1, lintOnlyQuestions: 1 }] });
    expect(r.ok && r.data.findings.map((x) => x.kind)).toEqual(["lint"]);
  });

  it("code_unfenced: 울타리 없는 코드 후보는 목록에만, 깨짐(plain 전환 후보)에는 넣지 않는다", async () => {
    const f = fakeDeps(admin, { subjects, questions: [q("a", "s1", "출력은?\nint main() {\n  return 0;\n}"), q("b", "s1", "```c\nint main() {\n}\n```")] });
    const r = await auditMarkdown(f.deps, { subjectId: "s1" });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.codeUnfencedQuestionIds).toEqual(["a"]);
    expect(r.data.brokenQuestionIds).toEqual([]);
    expect(r.data.subjects[0]).toMatchObject({ codeUnfencedQuestions: 1 });
    expect(r.data.findings.filter((x) => x.kind === "code_unfenced").map((x) => [x.questionId, x.place])).toEqual([["a", "질문"]]);
  });

  it("긴 본문은 앞 80자만", async () => {
    const f = fakeDeps(admin, { subjects, questions: [q("a", "s1", `${"가".repeat(100)} *x`)] });
    f.deps.markdownProbe = probe;
    const r = await auditMarkdown(f.deps, { subjectId: "s1" });
    expect(r.ok && r.data.findings[0].excerpt).toBe(`${"가".repeat(80)}…`);
  });

  it("S-2 힌트도 본다 · 리포지토리가 id 순으로 줘도 결과는 과목 → 세트(없으면 뒤) → 순번 순", async () => {
    const f = fakeDeps(admin, {
      subjects,
      questions: [
        q("a", "s1", "# 셋", { setId: "set2", ord: 1 }),
        q("b", "s1", "# 둘", { setId: "set1", ord: 2 }),
        q("c", "s1", "# 넷", { setId: null, ord: 0 }),
        q("d", "s1", "# 하나", { setId: "set1", ord: 1 }),
        q("e", "s1", "평범", { setId: "set1", ord: 3, hint: "# 힌트 제목" }),
      ],
    });
    const r = await auditMarkdown(f.deps, { subjectId: "s1" });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.findings.map((x) => [x.questionId, x.place])).toEqual([["d", "질문"], ["b", "질문"], ["e", "힌트"], ["a", "질문"], ["c", "질문"]]);
  });
});
