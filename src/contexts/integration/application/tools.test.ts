import { describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import type { CatalogApi, Question, Unit } from "@/contexts/catalog";
import type { LearningApi, QuestionStat } from "@/contexts/learning";
import type { KnowledgeApi, SearchHit } from "@/contexts/knowledge";
import { parseQuestionDoc } from "@/contexts/catalog";
import { z } from "zod";
import { CONTENT_DOC_MAX_BYTES } from "@/contexts/curriculum";
import { CONTENT_CALL_MAX_BYTES, CONTENT_IMPORT_MAX_DOCS } from "./content-guide";
import { fail, IMPORT_BATCH_LIMIT, json, SERVER_INSTRUCTIONS, SERVER_RULES, SERVER_VERSION, SERVER_VERSION_LINE, serverInfo, SUBJECT_CREATE_LIMIT_PER_HOUR, text, tools, TOOL_LIST, TOOL_NAMES, TOOL_SURFACE, TOOL_VERSION_TAG, withServerVersion, type ToolContext } from "./tools";

/**
 * MCP 도구는 규칙 없이 세 컨텍스트 공개 API 를 부르고 JSON 으로 바꾼다.
 * 가짜 Api 객체로 "어떤 메서드를 어떤 인자로 부르는가" 와 "응답 모양" 만 확인한다.
 */

const SUBJECT = "11111111-1111-4111-8111-111111111111";
const UNIT_A = "22222222-2222-4222-8222-222222222222";
const UNIT_A1 = "33333333-3333-4333-8333-333333333333";
const qid = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;

const user: CurrentUser = { id: "u1", email: "u@example.com", displayName: null, isAdmin: false, aiLimit: null };
const admin: CurrentUser = { ...user, isAdmin: true };

const units: Unit[] = [
  { id: UNIT_A, subjectId: SUBJECT, parentId: null, no: null, title: "Learning", sort: 1, priority: null },
  { id: UNIT_A1, subjectId: SUBJECT, parentId: UNIT_A, no: 1, title: "기초", sort: 1, priority: 1 },
];

const question = (n: number, patch: Partial<Question> = {}): Question => ({
  id: qid(n),
  subjectId: SUBJECT,
  unitId: UNIT_A1,
  setId: null,
  kind: "normal",
  lessonId: null,
  ord: n,
  prompt: `문제 ${n}`,
  choices: [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지 ${o}`, explanation: o === 1 ? "정답 해설" : null })),
  correctChoice: 1,
  explanation: "해설",
  hint: null,
  topic: "주제",
  difficulty: "medium",
  trapTypes: ["scope_change"],
  tags: [],
  points: null,
  needsReview: false,
  unitConfidence: null,
  sourceQuote: null,
  sourcePage: null,
  format: "markdown",
  ...patch,
});

const stat = (n: number, patch: Partial<QuestionStat> = {}): QuestionStat => ({
  questionId: qid(n),
  unitId: UNIT_A1,
  setId: null,
  kind: "normal",
  tags: [],
  topic: null,
  difficulty: null,
  trapTypes: [],
  attemptCount: 0,
  wrongCount: 0,
  lastCorrect: null,
  lastGradedAt: null,
  wrongAfter: false,
  confusedAfter: false,
  saved: false,
  lastWeakAt: null,
  ...patch,
});

type Fakes = { catalog?: Partial<CatalogApi>; learning?: Partial<LearningApi>; knowledge?: Partial<KnowledgeApi>; curriculum?: Partial<ToolContext["curriculum"]>; user?: CurrentUser
  access?: Partial<ToolContext["access"]>;
};
function ctx(f: Fakes = {}): ToolContext {
  return {
    user: f.user ?? user,
    access: (f.access ?? {}) as ToolContext["access"],
    // 대분류는 기본으로 없음 (과목 경로를 쓰는 도구가 한 번 읽는다)
    catalog: { listCategories: async () => [], ...f.catalog } as CatalogApi,
    learning: (f.learning ?? {}) as LearningApi,
    knowledge: (f.knowledge ?? {}) as KnowledgeApi,
    curriculum: (f.curriculum ?? {}) as ToolContext["curriculum"],
    appHost: "example.test",
  };
}
const parse = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);

describe("도구 목록", () => {
  it("도구 이름 15개 (v1 11개 + create_subject, grant_member, import_content, export_content)", () => {
    expect(TOOL_NAMES).toEqual(["list_subjects", "list_units", "list_questions", "get_question", "search_questions", "get_learning_summary", "get_authoring_guide", "import_questions", "create_subject", "grant_member", "list_sources", "search_sources", "get_source", "import_content", "export_content"]);
    expect(TOOL_LIST.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const t of TOOL_LIST) expect(t.description).toContain("v2");
  });
  it("M8 도구 집합 스냅숏: 이름 목록이 바뀌면 이 테스트가 깨진다 → TOOL_SURFACE·SERVER_VERSION 을 올리고 여기 함께 고친다", () => {
    expect({ version: SERVER_VERSION, surface: TOOL_SURFACE, names: TOOL_NAMES.join(",") }).toEqual({
      version: "2.11.0",
      surface: "2.11.0",
      names: "list_subjects,list_units,list_questions,get_question,search_questions,get_learning_summary,get_authoring_guide,import_questions,create_subject,grant_member,list_sources,search_sources,get_source,import_content,export_content",
    });
  });
  it("도구 힌트: 읽기 도구 11개는 readOnlyHint, 쓰기 도구 4개는 아니다 · import_questions·import_content 만 destructive (ChatGPT 가 읽기/쓰기를 가르는 기준)", () => {
    const readOnly = TOOL_LIST.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
    expect(readOnly).toEqual(["list_subjects", "list_units", "list_questions", "get_question", "search_questions", "get_learning_summary", "get_authoring_guide", "list_sources", "search_sources", "get_source", "export_content"]);
    const writes = TOOL_LIST.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name);
    expect(writes).toEqual(["import_questions", "create_subject", "grant_member", "import_content"]);
    expect(TOOL_LIST.filter((t) => t.annotations.destructiveHint).map((t) => t.name)).toEqual(["import_questions", "import_content"]);
    // search_sources 만 외부(임베딩 제공자)와 닿는다
    expect(TOOL_LIST.filter((t) => t.annotations.openWorldHint).map((t) => t.name)).toEqual(["search_sources"]);
  });
  it("M7 서버 정보는 등록 목록(TOOL_LIST)에서 만든다 (+ 도구 판 tool_surface)", () => {
    expect(serverInfo()).toEqual({ server_version: SERVER_VERSION, tool_surface: TOOL_SURFACE, tool_count: TOOL_LIST.length, tool_names: TOOL_LIST.map((t) => t.name) });
    expect(serverInfo().tool_count).toBe(15);
  });
  it("서버 안내(instructions)는 짧고 안정적: list_subjects 로 시작, 규칙은 응답의 rules 가 우선, 낡은 목록은 도구 판 vs tool_surface", () => {
    for (const w of ["list_subjects", "get_authoring_guide", "rules", "우선", "도구 판", "tool_surface", "새로고침"]) expect(SERVER_INSTRUCTIONS).toContain(w);
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(800);
  });
  it("응답 끝 줄은 스스로 설명한다 (낡은 클라이언트는 새 지시문·도구 판을 캐시하지 않았다): 한 줄, 판·다르거나 없으면·새로고침·rules 안내", () => {
    expect(SERVER_VERSION_LINE.startsWith(`tool_surface: ${TOOL_SURFACE} · server_version: ${SERVER_VERSION} — `)).toBe(true);
    expect(SERVER_VERSION_LINE).not.toContain("\n");
    for (const w of ["다르거나 없으면", "도구 목록이 낡은 것", "Refresh tools list", "ChatGPT", "새 대화", "list_subjects", "rules", "우선"]) expect(SERVER_VERSION_LINE).toContain(w);
  });
  it("낡은 도구 목록 알림: 모든 도구 설명 끝에 도구 판(TOOL_SURFACE), list_subjects 설명은 tool_surface·rules 를 돌려준다고 적는다", () => {
    expect(TOOL_VERSION_TAG).toBe("(도구 판 2.11.0)");
    expect(TOOL_VERSION_TAG).toBe(`(도구 판 ${TOOL_SURFACE})`);
    for (const t of TOOL_LIST) expect(t.description.endsWith(` ${TOOL_VERSION_TAG}`)).toBe(true);
    expect(tools.list_subjects.description).toContain("tool_surface");
    expect(tools.list_subjects.description).toContain("rules");
  });
  it("Q-37 바뀌는 규칙은 rules 에만: 정책 표지가 도구 설명·매개변수 설명·서버 안내에 없고 SERVER_RULES 에는 있다", () => {
    // 표지 = rules 로 옮긴 실제 문장의 조각과 한도 상수. 설명에 다시 쓰면 캐시된 낡은 설명이 rules 와 어긋난다
    const markers = [
      "include_check", "관리자", "개인 과목의 주인", "1시간", "check 로 검사", "check 를 먼저", "주소가 아니", "제거하고 다시 추가", "영어 표기", "기본 false", "10편",
      `${IMPORT_BATCH_LIMIT}문항`, `${SUBJECT_CREATE_LIMIT_PER_HOUR}개`, `${CONTENT_IMPORT_MAX_DOCS}편`, `${CONTENT_CALL_MAX_BYTES / 1024 / 1024}MB`, `${CONTENT_DOC_MAX_BYTES / 1024}KB`,
    ];
    // 숫자 + 단위(한도처럼 읽히는 것)도 설명에 두지 않는다. 입력 스키마(zod max)에 묶여 함께 바뀌는 것만 예외로 둔다
    const quantity = /\d+\s*(문항|개|편|KB|MB|조각|시간)/;
    const allowed: Record<string, string[]> = { get_source: ["최대 40조각"] };
    // 매개변수는 이름(include_check 등)이 아니라 설명(description)만 본다
    const descriptionsOf = (node: unknown): string[] =>
      Array.isArray(node) ? node.flatMap(descriptionsOf) : node && typeof node === "object" ? Object.entries(node).flatMap(([k, v]) => (k === "description" && typeof v === "string" ? [v] : descriptionsOf(v))) : [];
    const surfaces: [string, string][] = [
      ["instructions", SERVER_INSTRUCTIONS],
      ...TOOL_LIST.map((t): [string, string] => [t.name, [t.title, t.description, ...descriptionsOf(z.toJSONSchema(t.inputSchema))].join(" ")]),
    ];
    for (const [name, raw] of surfaces) {
      const s = (allowed[name] ?? []).reduce((acc, a) => acc.replace(a, ""), raw);
      for (const m of markers) expect(s, `"${m}" 가 ${name} 의 고정 설명에 있다`).not.toContain(m);
      expect(quantity.exec(s)?.[0] ?? null, `${name} 설명에 한도처럼 읽히는 숫자`).toBeNull();
    }
    for (const m of markers) expect(SERVER_RULES.some((r) => r.includes(m)), `"${m}" 가 rules 에 없다`).toBe(true);
    // 예외는 실제로 쓰이고 있어야 한다 (죽은 예외 방지)
    for (const [name, list] of Object.entries(allowed)) for (const a of list) expect(tools[name as keyof typeof tools].description).toContain(a);
    // 예외 숫자는 스키마의 상한과 같아야 한다 (설명만 남고 zod max 가 바뀌는 것 방지)
    const sourceCount = (z.toJSONSchema(tools.get_source.inputSchema) as unknown as { properties: { count: { maximum: number } } }).properties.count.maximum;
    expect(allowed.get_source).toEqual([`최대 ${sourceCount}조각`]);
  });
  it("SERVER_RULES: 한 줄에 규칙 하나 (빈 줄·줄바꿈 없음, 중복 없음), 지원 kind 목록과 한도 상수가 들어 있다", () => {
    expect(SERVER_RULES.length).toBeGreaterThan(10);
    for (const r of SERVER_RULES) {
      expect(r.trim()).toBe(r);
      expect(r).not.toBe("");
      expect(r).not.toContain("\n");
    }
    expect(new Set(SERVER_RULES).size).toBe(SERVER_RULES.length);
    const all = SERVER_RULES.join(" ");
    for (const w of [`${IMPORT_BATCH_LIMIT}문항까지`, "lesson, summary, unit, source, keywords", "app_link", "print_url", "include_check=false", "export_content 는 모르는 kind"]) expect(all).toContain(w);
  });
  it("rules 의 import_content 지원 kind 목록은 실제 처리표와 같다 (모르는 kind 거부 문구의 목록)", async () => {
    const r = await tools.import_content.run(ctx(), { kind: "nope", documents: ["x"], mode: "check" });
    const listed = /지원하는 kind: ([^.]+)\./.exec(r.content[0].text)?.[1];
    expect(listed).toBe("lesson, summary, unit, source, keywords");
    expect(SERVER_RULES.some((x) => x.includes(`지원 kind: ${listed}.`))).toBe(true);
  });
  it("모든 응답(JSON 객체·배열·문서·오류) 끝에 server_version 한 줄을 따로 붙이고 첫 content 는 글자 그대로 둔다", () => {
    for (const r of [json({ a: 1 }), json([1, 2]), text("# 문서"), fail("오류")]) {
      const w = withServerVersion(r);
      expect(w.content[0]).toEqual(r.content[0]);
      expect(w.content).toHaveLength(2);
      expect(w.content[1]).toEqual({ type: "text", text: SERVER_VERSION_LINE });
      expect(w.isError).toBe(r.isError);
    }
  });
});

describe("list_questions", () => {
  const questions = [question(1), question(2), question(3)];
  const stats = [stat(1, { attemptCount: 3, wrongCount: 2, lastCorrect: false, lastGradedAt: "2026-11-01T00:00:00.000Z", wrongAfter: true }), stat(2, { attemptCount: 1, wrongCount: 1, wrongAfter: true, saved: true })];
  function fakes() {
    const savedBoxIds = vi.fn(async () => ({ ok: true as const, data: [qid(1), qid(2), qid(3)] }));
    const questionsByIds = vi.fn(async (ids: string[]) => ids.map((id) => questions.find((q) => q.id === id)!));
    const notesFor = vi.fn(async (ids: string[]) => new Map(ids.filter((id) => id === qid(1)).map((id) => [id, "메모 1"])));
    const c = ctx({
      catalog: { getSubject: async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false, categoryId: "c1", slug: "intro" }), listUnits: async () => units, questionsByIds, listCategories: async () => [{ id: "c1", name: "갈래", sort: 1, createdAt: "", slug: "group" }] },
      learning: { savedBoxIds, questionStats: async () => stats, notesFor },
    });
    return { c, savedBoxIds, questionsByIds, notesFor };
  }

  it("대분류는 JSON 이고 과목에 대분류가 있을 때만 읽는다 (markdown·대분류 없음은 조회 없음)", async () => {
    const { c } = fakes();
    const listCategories = vi.fn(async () => []);
    c.catalog.listCategories = listCategories;
    const args = { subject_id: SUBJECT, filter: "all" as const, limit: 1, offset: 0, include_check: true };
    await tools.list_questions.run(c, { ...args, format: "markdown" });
    expect(listCategories).not.toHaveBeenCalled();
    c.catalog.getSubject = async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false, categoryId: null, slug: "intro" });
    expect(parse(await tools.list_questions.run(c, { ...args, format: "json" })).subject_path).toBe("etc/intro");
    expect(listCategories).not.toHaveBeenCalled();
  });

  it("대분류 읽기가 실패해도 문항은 돌려주고 subject_path 만 null", async () => {
    const { c } = fakes();
    c.catalog.listCategories = async () => { throw new Error("categories down"); };
    const r = await tools.list_questions.run(c, { subject_id: SUBJECT, filter: "all", limit: 1, offset: 0, format: "json", include_check: true });
    expect(r.isError).toBeUndefined();
    expect(parse(r)).toMatchObject({ subject_path: null, returned: 1 });
  });

  it("JSON 응답 맨 위에 과목 경로 subject_path (문항 모양은 그대로)", async () => {
    const out = parse(await tools.list_questions.run(fakes().c, { subject_id: SUBJECT, filter: "all", limit: 1, offset: 0, format: "json", include_check: true }));
    expect(out.subject_path).toBe("group/intro");
    expect(out.questions[0]).not.toHaveProperty("subject_path");
  });

  it("저장함 id 조회가 던져도 예외 대신 도구 오류로 돌려준다", async () => {
    const { c } = fakes();
    c.learning.savedBoxIds = async () => { throw new Error("db down"); };
    const r = await tools.list_questions.run(c, { subject_id: SUBJECT, filter: "all", limit: 5, offset: 0, format: "json", include_check: false });
    expect(r.isError).toBe(true);
  });

  it("저장함 id 조회가 err 를 돌려주면 도구 오류로 돌려준다", async () => {
    const { c } = fakes();
    c.learning.savedBoxIds = async () => ({ ok: false as const, error: "db down" });
    const r = await tools.list_questions.run(c, { subject_id: SUBJECT, filter: "all", limit: 5, offset: 0, format: "json", include_check: false });
    expect(r.isError).toBe(true);
  });

  it("입력 기본값: filter all, limit 50, offset 0, format json", () => {
    expect(tools.list_questions.inputSchema.parse({ subject_id: SUBJECT })).toEqual({ subject_id: SUBJECT, filter: "all", limit: 50, offset: 0, format: "json", include_check: true });
    expect(() => tools.list_questions.inputSchema.parse({ subject_id: SUBJECT, filter: "unknown" })).toThrow();
  });

  it("filter·unit_id 를 learning.savedBoxIds 에 넘기고, 쪽(offset/limit)은 id 목록에서 자른 뒤 본문을 받는다", async () => {
    const { c, savedBoxIds, questionsByIds, notesFor } = fakes();
    const r = await tools.list_questions.run(c, { subject_id: SUBJECT, unit_id: UNIT_A, filter: "wrong", limit: 2, offset: 1, format: "json", include_check: false });
    expect(savedBoxIds).toHaveBeenCalledWith(SUBJECT, "wrong", { unitId: UNIT_A, includeCheck: false });
    expect(questionsByIds).toHaveBeenCalledWith([qid(2), qid(3)]);
    expect(notesFor).toHaveBeenCalledWith([qid(2), qid(3)]);
    const out = parse(r);
    expect(out).toMatchObject({ total: 3, offset: 1, returned: 2 });
    expect(out.questions).toHaveLength(2);
    // 쪽 안에서는 많이 틀린 순 (q2 가 q3 보다 먼저)
    expect(out.questions.map((q: { no: number }) => q.no)).toEqual([2, 3]);
  });

  it("문항은 저장함 내보내기 v2 모양 (unit_path 배열, my_record), 메모가 붙는다", async () => {
    const { c } = fakes();
    const out = parse(await tools.list_questions.run(c, { subject_id: SUBJECT, filter: "all", limit: 50, offset: 0, format: "json", include_check: false }));
    const first = out.questions[0];
    expect(first).toMatchObject({
      subject: "과목",
      unit_path: ["Learning", "1강 - 기초"],
      no: 1,
      prompt: "문제 1",
      correct_choice: 1,
      trap_types: ["scope_change"],
      format: "markdown",
      choices: [{ ord: 1, text: "선지 1", explanation: "정답 해설" }, { ord: 2, text: "선지 2", explanation: null }, { ord: 3, text: "선지 3", explanation: null }, { ord: 4, text: "선지 4", explanation: null }],
      my_record: { attempts: 3, wrong_count: 2, confused_count: 0, last_result: "wrong", last_solved_at: "2026-11-01T00:00:00.000Z", wrong_picks: [], avg_seconds: null, saved_by_me: false, note: "메모 1" },
    });
    expect(first).not.toHaveProperty("id");
    expect(out.questions[1].my_record.saved_by_me).toBe(true);
    // 기록이 없는 문항도 빈 my_record 로 나온다
    expect(out.questions[2].my_record).toMatchObject({ attempts: 0, wrong_count: 0, last_result: null, note: null });
  });

  it("markdown 형식은 머리말 + 내보내기 Markdown, 과목이 없으면 isError", async () => {
    const { c } = fakes();
    const r = await tools.list_questions.run(c, { subject_id: SUBJECT, filter: "wrong", limit: 50, offset: 0, format: "markdown", include_check: false });
    const md = r.content[0].text;
    expect(md.startsWith("total=3 offset=0 returned=3\n\n# 과목\n")).toBe(true);
    expect(md).toContain("조건: wrong.");
    // D-023 문항 마크다운 문서 + 끝의 풀이 기록 절 — 그대로 다시 읽힌다
    // T-041 문서의 단원 줄은 저장된 제목 그대로 (번호 라벨은 풀이 기록 절에만)
    expect(md).toContain("## Learning > 기초\n\n### 1.\n\n문제 1\n\n- [x] 선지 1\n- [ ] 선지 2");
    expect(md).toContain("- Learning › 1강 - 기초 · 1번");
    expect(md).toContain("\n## 풀이 기록\n");
    const back = parseQuestionDoc(md);
    expect(back.questions.map((x) => [x.no, x.prompt, x.correct, x.unitPath, x.difficulty])).toEqual([1, 2, 3].map((n) => [n, `문제 ${n}`, [1], ["Learning", "기초"], "medium"]));
    expect(back.questions[0].choices[0].explanation).toBe("정답 해설");
    expect(back.questions.every((x) => x.warnings.length === 0)).toBe(true);
    const none = ctx({ catalog: { getSubject: async () => null, listUnits: async () => [] }, learning: { savedBoxIds: async () => ({ ok: true as const, data: [] as string[] }), questionStats: async () => [] } });
    const e = await tools.list_questions.run(none, { subject_id: SUBJECT, filter: "all", limit: 50, offset: 0, format: "json", include_check: false });
    expect(e.isError).toBe(true);
  });
});

describe("get_question", () => {
  it("문항 하나 = id + v2 문항 모양 (+ 본문 형식 format), 없으면 isError", async () => {
    const c = ctx({
      catalog: { questionsByIds: async (ids) => (ids[0] === qid(1) ? [question(1, { format: "plain" })] : []), getSubject: async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false }), listUnits: async () => units },
      learning: { questionStats: async () => [stat(1, { attemptCount: 1, wrongCount: 0, lastCorrect: true })], notesFor: async () => new Map([[qid(1), "메모"]]) },
    });
    expect(tools.get_question.inputSchema.parse({ question_id: qid(1) })).toEqual({ question_id: qid(1), format: "json" });
    const out = parse(await tools.get_question.run(c, { question_id: qid(1), format: "json" }));
    expect(out).toMatchObject({ id: qid(1), subject: "과목", unit_path: ["Learning", "1강 - 기초"], format: "plain", my_record: { attempts: 1, last_result: "correct", note: "메모" } });
    expect(out).not.toHaveProperty("needs_review"); // JSON 모양은 그대로
    expect(out.subject_path).toBeNull(); // 과목 키워드가 아직 없다
    // markdown 은 경로를 쓰지 않으므로 대분류를 읽지 않는다 (대분류가 있는 과목이어도)
    const listCategories = vi.fn(async () => []);
    c.catalog.listCategories = listCategories;
    c.catalog.getSubject = async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false, categoryId: "c1", slug: "intro" });
    await tools.get_question.run(c, { question_id: qid(1), format: "markdown" });
    expect(listCategories).not.toHaveBeenCalled();
    expect(parse(await tools.get_question.run(c, { question_id: qid(1), format: "json" })).subject_path).toBeNull(); // 대분류를 못 찾음
    expect(listCategories).toHaveBeenCalledTimes(1);
    expect((await tools.get_question.run(c, { question_id: qid(9), format: "json" })).isError).toBe(true);
    // D-023 markdown: 문항 마크다운 문서 한 문항 + 풀이 기록
    const md = (await tools.get_question.run(c, { question_id: qid(1), format: "markdown" })).content[0].text;
    expect(md).toContain("### 1.\n\n문제 1\n\n- [x] 선지 1");
    expect(md).toContain("> 메타: 난이도 2 · 주제 주제 · 함정 scope_change · format plain");
    expect(md).toContain("내 메모: 메모");
    expect(parseQuestionDoc(md).questions).toHaveLength(1);
  });
});

describe("복수 정답 응답 (PRD-multi-answer §5.4, MA21)", () => {
  // DB 에서 읽은 문항처럼 선지에 정답 표시(isCorrect)가 있다. correctChoice 는 MA9 값
  const marked = (n: number, correct: number[]) => question(n, { correctChoice: correct.length === 1 ? correct[0] : null, choices: [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지 ${o}`, explanation: null, isCorrect: correct.includes(o) })) });
  const qs = [marked(1, [1]), marked(2, [2, 4]), marked(3, [])];
  const c = ctx({
    catalog: { getSubject: async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false }), listUnits: async () => units, questionsByIds: async (ids) => ids.map((id) => qs.find((q) => q.id === id)!).filter(Boolean) },
    learning: { savedBoxIds: async () => ({ ok: true as const, data: qs.map((q) => q.id) }), questionStats: async () => [], notesFor: async () => new Map() },
  });
  const run = async (format: "json" | "markdown") => tools.list_questions.run(c, { subject_id: SUBJECT, filter: "all", limit: 50, offset: 0, format, include_check: true });

  it("list_questions: 복수 정답만 correct_choices 를 덧붙이고 correct_choice 는 null, 단일·정답 없음은 지금 모양 그대로", async () => {
    const out = parse(await run("json"));
    const byNo = new Map(out.questions.map((q: { no: number }) => [q.no, q]));
    expect(byNo.get(2)).toMatchObject({ correct_choice: null, correct_choices: [2, 4] });
    expect(byNo.get(1)).toMatchObject({ correct_choice: 1 });
    expect(byNo.get(3)).toMatchObject({ correct_choice: null });
    for (const n of [1, 3]) expect(byNo.get(n)).not.toHaveProperty("correct_choices");
    // 선지 모양은 그대로 (정답 표시를 선지에 싣지 않는다)
    for (const q of out.questions) for (const ch of q.choices) expect(Object.keys(ch)).toEqual(["ord", "text", "explanation"]);
  });
  it("get_question: 같은 모양 (+ id)", async () => {
    const one = parse(await tools.get_question.run(c, { question_id: qid(2), format: "json" }));
    expect(one).toMatchObject({ id: qid(2), correct_choice: null, correct_choices: [2, 4] });
    const single = parse(await tools.get_question.run(c, { question_id: qid(1), format: "json" }));
    expect(single.correct_choice).toBe(1);
    expect(single).not.toHaveProperty("correct_choices");
  });
  it("markdown: 정답 선지마다 [x] — 다시 읽으면 같은 정답 (MA20)", async () => {
    const md = (await run("markdown")).content[0].text;
    expect(md).toContain("### 2.\n\n문제 2\n\n- [ ] 선지 1\n- [x] 선지 2\n- [ ] 선지 3\n- [x] 선지 4");
    const back = parseQuestionDoc(md);
    expect(back.questions.map((q) => [q.no, q.correct])).toEqual([[1, [1]], [2, [2, 4]], [3, []]]);
    const gq = (await tools.get_question.run(c, { question_id: qid(2), format: "markdown" })).content[0].text;
    expect(parseQuestionDoc(gq).questions[0].correct).toEqual([2, 4]);
  });
});

describe("search_sources", () => {
  const hit = (patch: Partial<SearchHit> = {}): SearchHit => ({
    id: "c1",
    sourceId: "s1",
    ord: 3,
    page: 12,
    heading: "1장",
    content: "본문",
    sourceTitle: "교재",
    sourceUrl: "https://origin.example/doc",
    kind: "book",
    unitId: UNIT_A1,
    unitNo: 1,
    score: 0.5,
    vecRank: 1,
    kwRank: null,
    label: "책 p.12",
    snippet: "본문",
    scope: "unit",
    ...patch,
  });

  it("knowledge.searchSources 에 unit_id 를 unitIds 배열로 넘기고, 응답은 mode + results[snake_case + app_link]", async () => {
    const searchSources = vi.fn(async () => [hit()]);
    const c = ctx({ knowledge: { searchSources }, catalog: { listUnits: async () => units } });
    const args = tools.search_sources.inputSchema.parse({ subject_id: SUBJECT, query: "기초", unit_id: UNIT_A1 });
    expect(args.limit).toBe(8);
    const out = parse(await tools.search_sources.run(c, args));
    expect(searchSources).toHaveBeenCalledWith({ subjectId: SUBJECT, query: "기초", unitIds: [UNIT_A1], limit: 8 });
    expect(out.mode).toBe("hybrid");
    expect(out.results).toEqual([
      {
        chunk_id: "c1",
        source_id: "s1",
        source_title: "교재",
        kind: "book",
        url: "https://origin.example/doc",
        unit_path: ["Learning", "1강 - 기초"],
        page: 12,
        heading: "1장",
        label: "책 p.12",
        score: 0.5,
        vec_rank: 1,
        kw_rank: null,
        content: "본문",
        app_link: "https://example.test/sources/s1?chunk=c1",
      },
    ]);
  });

  it("순위 정보가 없으면 keyword 모드, unit_id 없으면 unitIds null", async () => {
    const searchSources = vi.fn(async () => [hit({ vecRank: null, kwRank: null })]);
    const c = ctx({ knowledge: { searchSources }, catalog: { listUnits: async () => units } });
    const out = parse(await tools.search_sources.run(c, { subject_id: SUBJECT, query: "학교", limit: 3 }));
    expect(searchSources).toHaveBeenCalledWith({ subjectId: SUBJECT, query: "학교", unitIds: null, limit: 3 });
    expect(out.mode).toBe("keyword");
  });
});

describe("import_questions", () => {
  const report = { mode: "check" as const, received: 1, valid: 1, failed: 0, duplicates_with_existing: 0, problems: [], duplicates: [] };
  const q = { subject: "과목", unit_path: ["Learning", "1강 - 기초"], prompt: "문제", correct_choice: 1, choices: ["a", "b", "c", "d"] };

  it("관리자가 아니면 거부하고 catalog 를 부르지 않는다", async () => {
    const importQuestions = vi.fn();
    const r = await tools.import_questions.run(ctx({ catalog: { importQuestions } }), { questions: [q], mode: "check" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("관리자");
    expect(importQuestions).not.toHaveBeenCalled();
  });

  it("check: 기본 mode, 배열(v1)을 그대로 catalog.importQuestions 에 넘긴다", async () => {
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: { ...report, next: "문제 없음" } }));
    const args = tools.import_questions.inputSchema.parse({ questions: [q] });
    expect(args.mode).toBe("check");
    const out = parse(await tools.import_questions.run(ctx({ user: admin, catalog: { importQuestions } }), args));
    expect(importQuestions).toHaveBeenCalledWith({ questions: [q], mode: "check", setTitle: undefined });
    expect(out).toMatchObject({ mode: "check", valid: 1, next: "문제 없음" });
  });

  it("commit: v2 봉투 { format, version, questions } 는 벗겨서 넘기고 set_title 을 setTitle 로", async () => {
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: { ...report, mode: "commit" as const, results: [{ subject: "과목", inserted: 1, updated: 0 }] } }));
    const args = tools.import_questions.inputSchema.parse({ questions: { format: "mcquiz-questions", version: 2, questions: [q] }, mode: "commit", set_title: "세트 A" });
    const out = parse(await tools.import_questions.run(ctx({ user: admin, catalog: { importQuestions } }), args));
    expect(importQuestions).toHaveBeenCalledWith({ questions: [q], mode: "commit", setTitle: "세트 A" });
    expect(out.results).toEqual([{ subject: "과목", inserted: 1, updated: 0 }]);
  });

  it("catalog 가 err 를 돌려주면 isError 로 전달", async () => {
    const importQuestions = vi.fn(async () => ({ ok: false as const, error: "넣을 수 있는 문항이 없습니다." }));
    const r = await tools.import_questions.run(ctx({ user: admin, catalog: { importQuestions } }), { questions: [q], mode: "commit" });
    expect(r).toEqual({ content: [{ type: "text", text: "넣을 수 있는 문항이 없습니다." }], isError: true });
  });

  it(`M9 한 번에 ${IMPORT_BATCH_LIMIT}문항까지: 100 은 넘기고, 101 은 check·commit 모두 catalog 를 부르지 않고 나눠 보내라는 오류`, async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...q, prompt: `문제 ${i}` }));
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: report }));
    const c = ctx({ user: admin, catalog: { importQuestions } });
    expect((await tools.import_questions.run(c, { questions: many(99), mode: "check" })).isError).toBeFalsy();
    expect((await tools.import_questions.run(c, { questions: many(100), mode: "commit" })).isError).toBeFalsy();
    expect(importQuestions).toHaveBeenCalledTimes(2);
    for (const mode of ["check", "commit"] as const) {
      const r = await tools.import_questions.run(c, { questions: { questions: many(101) }, mode });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain("101문항은 한 번에 100개까지. 나눠 보내세요");
    }
    expect(importQuestions).toHaveBeenCalledTimes(2);
    // 상한 안내는 도구 설명이 아니라 rules 에 (Q-37)
    expect(SERVER_RULES.some((r) => r.includes(`${IMPORT_BATCH_LIMIT}문항까지`))).toBe(true);
  });

  const doc = (n: number) => Array.from({ length: n }, (_, i) => `## Learning > 1강 - 기초\n### ${i + 1}.\n문제 ${i}\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n`).join("\n");

  it("D-023 markdown: 문서 + subject_id 를 catalog.importQuestions 에 넘긴다 (도구 수·이름 불변)", async () => {
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: report }));
    const args = tools.import_questions.inputSchema.parse({ markdown: doc(2), subject_id: SUBJECT });
    expect(args.mode).toBe("check");
    expect((await tools.import_questions.run(ctx({ user: admin, catalog: { importQuestions } }), args)).isError).toBeFalsy();
    expect(importQuestions).toHaveBeenCalledWith({ markdown: doc(2), subjectId: SUBJECT, mode: "check", setTitle: undefined });
    expect(tools.import_questions.description).toContain("markdown");
  });

  it("D-023 markdown: questions 와 둘 다 / 둘 다 없음 / subject_id 없음은 catalog 를 부르지 않고 오류", async () => {
    const importQuestions = vi.fn();
    const c = ctx({ user: admin, catalog: { importQuestions } });
    const both = await tools.import_questions.run(c, { questions: [q], markdown: doc(1), subject_id: SUBJECT, mode: "check" });
    expect(both.isError && both.content[0].text).toContain("하나만");
    expect((await tools.import_questions.run(c, { mode: "check" })).isError).toBe(true);
    const noSubject = await tools.import_questions.run(c, { markdown: doc(1), mode: "check" });
    expect(noSubject.isError && noSubject.content[0].text).toContain("subject_id");
    expect(importQuestions).not.toHaveBeenCalled();
  });

  it("S11 questions 와 subject_id 를 같이 보내면 subjectId 도 넘겨 catalog 가 problems 에 경고한다", async () => {
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: report }));
    await tools.import_questions.run(ctx({ user: admin, catalog: { importQuestions } }), { questions: [q], subject_id: SUBJECT, mode: "check" });
    expect(importQuestions).toHaveBeenCalledWith({ questions: [q], mode: "check", setTitle: undefined, subjectId: SUBJECT });
  });

  it(`D-023 markdown 도 ${IMPORT_BATCH_LIMIT}문항 상한 (파싱한 문항 수로)`, async () => {
    const importQuestions = vi.fn(async () => ({ ok: true as const, data: report }));
    const c = ctx({ user: admin, catalog: { importQuestions } });
    expect((await tools.import_questions.run(c, { markdown: doc(100), subject_id: SUBJECT, mode: "check" })).isError).toBeFalsy();
    const r = await tools.import_questions.run(c, { markdown: doc(101), subject_id: SUBJECT, mode: "commit" });
    expect(r.isError && r.content[0].text).toContain(`문항이 ${IMPORT_BATCH_LIMIT}개를 넘습니다. 나눠 보내세요.`);
    expect(importQuestions).toHaveBeenCalledTimes(1);
  });

  it("잘못된 format 값·빈 배열은 입력 단계에서 거부", () => {
    expect(() => tools.import_questions.inputSchema.parse({ questions: { format: "other", questions: [q] } })).toThrow();
    expect(() => tools.import_questions.inputSchema.parse({ questions: [] })).toThrow();
  });
});

describe("list_subjects / get_source", () => {
  it("list_subjects: 서버 정보(server_version·tool_surface·tool_count·tool_names) + 지금 규칙(rules) + 과목별 문항 수를 조회 한 번으로 question_count 에, 이름순", async () => {
    // 문항이 없는 과목(s2)은 키가 없다 → 0
    const questionCountsBySubject = vi.fn(async () => new Map([["s1", 5], ["s9", 7]]));
    const questionCountsByUnit = vi.fn(async () => new Map<string, number>());
    const c = ctx({
      catalog: {
        listSubjects: async () => [
          { id: "s2", name: "나", visibility: "restricted", createdAt: "", examOnly: false },
          { id: "s1", name: "가", visibility: "public", createdAt: "", examOnly: false, slug: "alpha" },
        ],
        questionCountsBySubject,
        questionCountsByUnit,
      },
    });
    const out = await tools.list_subjects.run(c, {});
    expect(questionCountsBySubject).toHaveBeenCalledTimes(1);
    expect(questionCountsByUnit).not.toHaveBeenCalled();
    // 응답 글자(필드 순서 포함): 예전 네 칸 뒤에 주소 키워드 칸이 붙는다 (s1 은 대분류 없음 → etc, s2 는 키워드 없음 → null)
    const expected = {
      server_version: SERVER_VERSION,
      tool_surface: TOOL_SURFACE,
      tool_count: 15,
      tool_names: TOOL_NAMES,
      rules: SERVER_RULES,
      subjects: [
        { id: "s1", name: "가", visibility: "public", question_count: 5, slug: "alpha", category: null, path: "etc/alpha" },
        { id: "s2", name: "나", visibility: "restricted", question_count: 0, slug: null, category: null, path: null },
      ],
    };
    expect(out.content[0].text).toBe(JSON.stringify(expected, null, 2));
  });

  it("list_subjects 경로: 대분류 키워드/과목 키워드, 대분류 키워드가 비거나 대분류를 못 찾으면 null, 대분류 조회는 한 번", async () => {
    const listCategories = vi.fn(async () => [
      { id: "c1", name: "갈래 하나", sort: 1, createdAt: "", slug: "group-one" },
      { id: "c2", name: "갈래 둘", sort: 2, createdAt: "", slug: null },
    ]);
    const subj = (id: string, categoryId: string | null, slug: string | null) => ({ id, name: `과목 ${id}`, visibility: "public" as const, createdAt: "", examOnly: false, categoryId, slug });
    const c = ctx({
      catalog: { listSubjects: async () => [subj("a", "c1", "first"), subj("b", "c2", "second"), subj("c", "c9", "third"), subj("d", null, "fourth"), subj("e", "c1", null)], questionCountsBySubject: async () => new Map(), listCategories },
    });
    const rows = parse(await tools.list_subjects.run(c, {})).subjects as { id: string; slug: string | null; category: unknown; path: string | null }[];
    expect(listCategories).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => [r.id, r.slug, r.category, r.path])).toEqual([
      ["a", "first", { name: "갈래 하나", slug: "group-one" }, "group-one/first"],
      ["b", "second", { name: "갈래 둘", slug: null }, null],
      ["c", "third", null, null],
      ["d", "fourth", null, "etc/fourth"],
      ["e", null, { name: "갈래 하나", slug: "group-one" }, null],
    ]);
  });

  it("list_subjects: 대분류 읽기가 실패해도 도구는 성공하고 대분류 있는 과목의 category·path 만 null (진단 입구를 막지 않는다)", async () => {
    const c = ctx({
      catalog: {
        listSubjects: async () => [
          { id: "a", name: "가", visibility: "public", createdAt: "", examOnly: false, categoryId: "c1", slug: "first" },
          { id: "b", name: "나", visibility: "public", createdAt: "", examOnly: false, categoryId: null, slug: "second" },
        ],
        questionCountsBySubject: async () => new Map(),
        listCategories: async () => { throw new Error("categories down"); },
      },
    });
    const r = await tools.list_subjects.run(c, {});
    expect(r.isError).toBeUndefined();
    const out = parse(r);
    expect(out.tool_count).toBe(15);
    expect(out.subjects.map((x: { category: unknown; path: unknown }) => [x.category, x.path])).toEqual([[null, null], [null, "etc/second"]]);
  });

  it("list_units: 단원마다 slug 와 최상위부터의 slug_path (비면 null 자리)", async () => {
    const c = ctx({
      catalog: { listUnits: async () => [{ ...units[0], slug: "learning" }, units[1]], questionCountsByUnit: async () => new Map() },
      learning: { unitRoundScores: async () => [] },
    });
    const rows = parse(await tools.list_units.run(c, { subject_id: SUBJECT })) as { id: string; slug: string | null; slug_path: (string | null)[] }[];
    expect(rows.map((r) => [r.id, r.slug, r.slug_path])).toEqual([
      [UNIT_A, "learning", ["learning"]],
      [UNIT_A1, null, ["learning", null]],
    ]);
  });

  it("get_source: knowledge.getSource + readChunks(from_ord, count) → source/from_ord/next_ord/chunks", async () => {
    const readChunks = vi.fn(async () => ({ chunks: [{ id: "c21", sourceId: "s1", ord: 21, page: null, heading: "2장", content: "내용" }], total: 50, nextOrd: 22 }));
    const c = ctx({
      knowledge: { getSource: async () => ({ id: "s1", subjectId: SUBJECT, unitId: UNIT_A1, kind: "script", title: "스크립트", url: null, pageRange: null, createdAt: "" }), readChunks },
      catalog: { listUnits: async () => units },
    });
    const out = parse(await tools.get_source.run(c, { source_id: "s1", from_ord: 21, count: 1 }));
    expect(readChunks).toHaveBeenCalledWith("s1", 21, 1);
    expect(out).toEqual({
      source: { id: "s1", title: "스크립트", kind: "script", url: null, unit_path: ["Learning", "1강 - 기초"], page_range: null, total_chunks: 50 },
      from_ord: 21,
      next_ord: 22,
      chunks: [{ ord: 21, page: null, heading: "2장", content: "내용" }],
    });
  });

  describe("create_subject / grant_member (D-019)", () => {
    const subj = (name: string, minutesAgo: number) => ({ id: `s-${name}`, name, visibility: "restricted" as const, createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), examOnly: false });
    it("비관리자는 거부", async () => {
      const c = ctx({ user: { ...user, isAdmin: false } });
      expect((await tools.create_subject.run(c, { name: "새 과목", visibility: "restricted" })).isError).toBe(true);
      expect((await tools.grant_member.run(c, { subject_id: SUBJECT, email: "a@x.com" })).isError).toBe(true);
    });
    it("같은 이름이면 만들지 않고 돌려주고, 1시간 5개를 넘기면 거부, 아니면 만든다", async () => {
      const created: string[] = [];
      const base = {
        createSubject: async (name: string, visibility: "public" | "restricted") => { created.push(name); return { ok: true as const, data: { id: "new", name, visibility, createdAt: new Date().toISOString(), examOnly: false } }; },
      };
      const c1 = ctx({ user: { ...user, isAdmin: true }, catalog: { ...base, listSubjects: async () => [subj("기존", 500)] } });
      const dup = JSON.parse((await tools.create_subject.run(c1, { name: "기존", visibility: "restricted" })).content[0].text);
      expect(dup.created).toBe(false);
      const c2 = ctx({ user: { ...user, isAdmin: true }, catalog: { ...base, listSubjects: async () => [1, 2, 3, 4, 5].map((i) => subj(`s${i}`, 10)) } });
      expect((await tools.create_subject.run(c2, { name: "여섯째", visibility: "restricted" })).isError).toBe(true);
      const c3 = ctx({ user: { ...user, isAdmin: true }, catalog: { ...base, listSubjects: async () => [subj("s1", 10), subj("s2", 90)] } });
      const made = JSON.parse((await tools.create_subject.run(c3, { name: "새 과목", visibility: "restricted" })).content[0].text);
      expect(made.created).toBe(true);
      expect(created).toEqual(["새 과목"]);
    });
    it("grant_member 는 access 공개 API 를 호출", async () => {
      const calls: string[] = [];
      const c = ctx({ user: { ...user, isAdmin: true }, access: { grantMember: async (s, e) => { calls.push(`${s}:${e}`); return { ok: true as const, data: { userId: "u1" } }; } } });
      const r = JSON.parse((await tools.grant_member.run(c, { subject_id: SUBJECT, email: "b@x.com" })).content[0].text);
      expect(r.user_id).toBe("u1");
      expect(calls).toEqual([`${SUBJECT}:b@x.com`]);
    });
  });
});

describe("개념 확인 문항 포함 인자 (include_check, 기본 true, D-054)", () => {
  it("기본은 넣고, 끄면 학습 요약·검색·문항 목록에 그대로 넘긴다", async () => {
    const learningSummary = vi.fn<LearningApi["learningSummary"]>(async () => ({ ok: true as const, data: "요약" }));
    const searchQuestions = vi.fn<CatalogApi["searchQuestions"]>(async () => []);
    const savedBoxIds = vi.fn(async () => ({ ok: true as const, data: [] as string[] }));
    const c = ctx({
      catalog: { getSubject: async () => ({ id: SUBJECT, name: "과목", visibility: "public", createdAt: "", examOnly: false }), listUnits: async () => units, searchQuestions, questionsByIds: async () => [] },
      learning: { learningSummary, savedBoxIds, questionStats: async () => [], notesFor: async () => new Map() },
    });
    await tools.get_learning_summary.run(c, tools.get_learning_summary.inputSchema.parse({ subject_id: SUBJECT }));
    await tools.get_learning_summary.run(c, tools.get_learning_summary.inputSchema.parse({ subject_id: SUBJECT, include_check: false }));
    expect(learningSummary.mock.calls.map((a) => a[3])).toEqual([true, false]);
    await tools.search_questions.run(c, tools.search_questions.inputSchema.parse({ subject_id: SUBJECT, query: "학교" }));
    await tools.search_questions.run(c, tools.search_questions.inputSchema.parse({ subject_id: SUBJECT, query: "학교", include_check: false }));
    expect(searchQuestions.mock.calls.map((a) => a[3])).toEqual([true, false]);
    await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: SUBJECT }));
    await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: SUBJECT, include_check: false }));
    expect((savedBoxIds.mock.calls as unknown[][]).map((a) => (a[2] as { includeCheck: boolean }).includeCheck)).toEqual([true, false]);
  });
});

describe("import_content · export_content · 안내", () => {
  const report = { kind: "lesson", mode: "check", subjectId: SUBJECT, unitId: UNIT_A1, unitPath: ["Learning"], track: null, title: "t", status: "published", pages: 1, action: "create", lessonId: null, version: 1, checks: { add: 3 }, progressTrimmed: 0, warnings: [] };
  const fakeCurriculum = (patch: Partial<ToolContext["curriculum"]> = {}) => ({ importContent: vi.fn(async () => ({ ok: true as const, data: report as never })), exportContent: vi.fn(), ...patch });

  it("get_authoring_guide 끝에 레슨·요약 두 형식이 붙는다", async () => {
    const c = ctx({ catalog: { authoringGuide: async () => "# 문항 안내" } });
    const t = (await tools.get_authoring_guide.run(c, {})).content[0].text;
    expect(t).toContain("# 문항 안내");
    expect(t).toContain("mcquiz-lesson v1");
    expect(t).toContain("mcquiz-summary v1");
  });

  it("get_authoring_guide: 안내 글(첫 content)은 그대로 두고 다음 content 에 지금 규칙 { rules } 를 JSON 으로 붙인다", async () => {
    const c = ctx({ catalog: { authoringGuide: async () => "# 문항 안내" } });
    const r = await tools.get_authoring_guide.run(c, {});
    expect(r.content).toHaveLength(2);
    expect(r.content[0].text.startsWith("# 문항 안내")).toBe(true);
    expect(JSON.parse(r.content[1].text)).toEqual({ rules: SERVER_RULES });
  });

  it("import_content: check 는 문서마다 한 번, 응답은 snake_case, 관리자 여부로 막지 않는다(DB 가 판정)", async () => {
    const cur = fakeCurriculum();
    const c = ctx({ curriculum: cur });
    const r = parse(await tools.import_content.run(c, { kind: "lesson", documents: ["---\ntitle: a\n---\n본문", { title: "b" }], mode: "check" }));
    expect(cur.importContent).toHaveBeenCalledTimes(2);
    expect(r.saved).toBe(0);
    expect(r.results[0].report).toMatchObject({ unit_path: ["Learning"], action: "create", progress_trimmed: 0 });
  });

  it("import_content: commit 은 전부 검사에 통과해야 저장한다 (하나라도 틀리면 아무것도 저장 안 함)", async () => {
    const importContent = vi.fn(async (i: { mode: string; text?: string }) => (i.text === "bad" ? { ok: false as const, error: "틀림" } : { ok: true as const, data: report as never }));
    const c = ctx({ curriculum: fakeCurriculum({ importContent }) });
    const r = await tools.import_content.run(c, { kind: "lesson", documents: ["ok", "bad"], mode: "commit" });
    expect(r.isError).toBe(true);
    expect(parse(r)).toMatchObject({ saved: 0, problems: [{ index: 2, error: "틀림" }] });
    expect(importContent.mock.calls.every((a) => a[0].mode === "check")).toBe(true);
    const ok = parse(await tools.import_content.run(c, { kind: "lesson", documents: ["ok", "ok2"], mode: "commit" }));
    expect(ok).toMatchObject({ saved: 2, failed: 0 });
  });

  it("import_content: 합계 3MB 를 넘으면 use case 를 부르지 않고 거부한다", async () => {
    const cur = fakeCurriculum();
    const big = "가".repeat(600_000); // 1.8MB
    const r = await tools.import_content.run(ctx({ curriculum: cur }), { kind: "summary", documents: [big, big], mode: "check" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("3MB");
    expect(cur.importContent).not.toHaveBeenCalled();
  });

  it("export_content: 권한 오류는 그대로 오류, 성공은 items 와 페이지 정보, 3MB 초과는 거부", async () => {
    const item = (n: number, content: string) => ({ id: `l${n}`, unitPath: ["a"], track: null, title: `t${n}`, status: "published" as const, content });
    const exportContent = vi.fn(async () => ({ ok: true as const, data: { kind: "lesson" as const, subjectId: SUBJECT, format: "md" as const, items: [item(1, "x"), item(2, "y"), item(3, "z")] } }));
    const c = ctx({ curriculum: fakeCurriculum({ exportContent }) });
    const r = parse(await tools.export_content.run(c, { kind: "lesson", subject_id: SUBJECT, format: "md", offset: 1, limit: 1 }));
    expect(r).toMatchObject({ print_url: `https://example.test/learn/roadmap/${SUBJECT}/print`, total_items: 3, offset: 1, returned: 1, next_offset: 2, items: [{ id: "l2", unit_path: ["a"], content: "y" }] });
    const denied = ctx({ curriculum: fakeCurriculum({ exportContent: async () => ({ ok: false as const, error: "권한 없음", code: "forbidden" as const }) }) });
    expect((await tools.export_content.run(denied, { kind: "lesson", subject_id: SUBJECT, format: "md", offset: 0 })).isError).toBe(true);
    const huge = ctx({ curriculum: fakeCurriculum({ exportContent: async () => ({ ok: true as const, data: { kind: "lesson" as const, subjectId: SUBJECT, format: "md" as const, items: [item(1, "가".repeat(700_000)), item(2, "가".repeat(700_000))] } }) }) });
    const big = await tools.export_content.run(huge, { kind: "lesson", subject_id: SUBJECT, format: "md", offset: 0 });
    expect(big.isError).toBe(true);
    expect(big.content[0].text).toContain("3MB");
    expect(parse(await tools.export_content.run(huge, { kind: "lesson", subject_id: SUBJECT, format: "md", offset: 0, limit: 1 })).returned).toBe(1);
  });

  it("export_content: print_url 은 앱의 키워드 주소 (대분류·과목 키워드, 개인 과목은 etc)", async () => {
    const exportContent = vi.fn(async () => ({ ok: true as const, data: { kind: "summary" as const, subjectId: SUBJECT, format: "md" as const, items: [] } }));
    const subject = { id: SUBJECT, name: "과목", visibility: "public" as const, createdAt: "", examOnly: false, categoryId: "c1", slug: "intro" };
    const c = ctx({ curriculum: fakeCurriculum({ exportContent }), catalog: { getSubject: async () => subject, listCategories: async () => [{ id: "c1", name: "갈래", sort: 1, createdAt: "", slug: "group" }] } });
    expect(parse(await tools.export_content.run(c, { kind: "summary", subject_id: SUBJECT, format: "md", offset: 0 })).print_url).toBe("https://example.test/learn/summary/group/intro/print");
    c.catalog.getSubject = async () => ({ ...subject, visibility: "personal", ownerId: "u1", categoryId: null, slug: "my-intro" });
    expect(parse(await tools.export_content.run(c, { kind: "lesson", subject_id: SUBJECT, format: "md", offset: 0 })).print_url).toBe("https://example.test/learn/roadmap/etc/my-intro/print");
  });
});
