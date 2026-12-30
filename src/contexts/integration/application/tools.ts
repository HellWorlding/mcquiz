import { z } from "zod";
import type { Result } from "@/shared/result";
import type { CurrentUser } from "@/contexts/access";
import { parseQuestionDoc, subjectAddress, subjectHref, subjectSlugPath, unitPathOf, unitSlugPathOf, type CatalogApi, type Category, type Question, type Subject, type Unit } from "@/contexts/catalog";
import { buildSavedExport, exportQuestionJson, questionDocWriter, recordFromStat, LEARNING_FILTERS, type ExportQuestion, type ExportRow, type ExportUnit, type LearningApi, type QuestionStat } from "@/contexts/learning";
import type { KnowledgeApi } from "@/contexts/knowledge";
import { LESSON_FORMAT, SUMMARY_FORMAT, printHref, type ContentExport, type ContentImportReport, type ContentKind, type ContentResult, type ImportContentInput, type KeywordsImportInput, type KeywordsImportReport } from "@/contexts/curriculum";
import { byteLength, contentGuide, CONTENT_CALL_MAX_BYTES, CONTENT_IMPORT_MAX_DOCS } from "./content-guide";
import { importSources, importUnits, type Doc, type KindArgs, type KindOutcome } from "./content-kinds";

/**
 * MCP 도구 정의 (Integration). 도구는 규칙을 갖지 않는다 — 각 컨텍스트의 공개 API 를 부르고 결과를 JSON/Markdown 으로 바꾸기만 한다.
 * 응답 JSON 은 저장함 내보내기 v2 와 같은 모양(exportQuestionJson)이다.
 * 인증·DB·시간 제한은 infrastructure(register.ts, mcp-auth.ts)가 맡고, 여기는 ToolContext 만 받는다 (가짜 Api 로 단위 테스트).
 */

/** 도구 집합(이름)이나 응답 모양이 바뀌면 반드시 올린다 (M8 — tools.test.ts 의 스냅숏이 이름 목록과 함께 고정한다) */
export const SERVER_VERSION = "2.10.0";

/**
 * 모든 도구 설명 끝에 붙는 판 표시. 클라이언트는 도구 설명을 캐시하므로, 낡은 클라이언트는 옛 판을 보여 준다 →
 * 응답에 붙는 server_version(withServerVersion)과 비교해 도구 목록이 낡았는지 알 수 있다.
 */
export const TOOL_VERSION_TAG = `(도구 판 ${SERVER_VERSION})`;

/** MCP import_questions 한 번에 받는 문항 수 상한 (D-020). 넘으면 저장하지 않고 나눠 보내라고 안내한다 */
export const IMPORT_BATCH_LIMIT = 100;

export const SERVER_INSTRUCTIONS =
  `mcquiz 는 객관식 퀴즈 앱입니다. 먼저 list_subjects 로 과목 id 를 얻고, list_units / list_questions / get_learning_summary 로 문항과 학습 기록을 읽으세요. 자료가 올라온 과목은 list_sources / search_sources(하이브리드 검색) / get_source 로 원자료 조각을 읽고 근거로 삼으세요. 새 과목이 필요하면 create_subject(관리자, 1시간 5개) 로 만들고 제한 과목은 grant_member 로 사용자를 추가하세요. 새 문항을 만들 때는 get_authoring_guide 를 읽고 import_questions(mode=check) 로 검사한 뒤 commit 하세요. 문항은 JSON(questions) 또는 노션·옵시디언에서 쓴 그대로의 문항 마크다운 문서(markdown + subject_id)로 보낼 수 있고, list_questions·get_question 의 format=markdown 응답이 같은 문서 형식입니다. import_questions 는 한 번에 ${IMPORT_BATCH_LIMIT}문항까지이니 더 많으면 나눠서 check→commit 을 반복하세요. 모든 도구 응답 끝에는 server_version 이, 도구 설명 끝에는 "(도구 판 …)" 이 붙습니다. 응답의 server_version 이 그 도구 설명의 도구 판과 다르거나 도구 판이 없거나, list_subjects 응답의 tool_count·tool_names 가 지금 보이는 도구 목록과 다르면 도구 목록이 낡은 것이니, 사용자에게 다음을 알리세요: 먼저 커넥터 설정에서 도구 목록 새로고침(Claude: Refresh tools list, ChatGPT: 커넥터의 Refresh)을 하고 새 대화를 연다. 그래도 옛 목록이면 그때 커넥터를 제거하고 다시 추가한다. 레슨·키워드 요약은 get_authoring_guide 의 형식을 읽고 import_content(mode=check 먼저) 로 넣고 export_content 로 꺼냅니다 (관리자 또는 자기 개인 과목 주인만 쓸 수 있습니다). 단원(kind=unit)·원자료(kind=source)도 import_content 로 넣습니다(관리자만, check 먼저). 개념 확인 문항도 기본으로 문항 목록·검색·학습 요약에 포함되며 include_check=false 로 뺍니다. list_subjects 의 path("<대분류>/<과목>", 대분류 없으면 etc)는 과목의 키워드 경로, list_units 의 slug_path 는 단원의 키워드 경로이며(아직 채우지 않았으면 null) 주소가 아닙니다. path 로 URL 을 만들지 말고, 링크는 응답의 app_link·print_url 칸에 있는 것만 쓰세요. 응답 형식은 v2 (저장함 내보내기 mcquiz-saved-export v2 와 같은 문항 모양) 입니다.`;

/** 도구가 받는 것: 토큰 사용자와 세 컨텍스트의 공개 API. appHost 는 app_link 를 만들 때 쓴다 */
/** Access 공개 API 중 도구가 쓰는 부분 */
export type AccessTools = { grantMember(subjectId: string, email: string): Promise<Result<{ userId: string }>> };

/** Curriculum 공개 API 중 도구가 쓰는 부분 (레슨·요약 반입·내보내기). 권한은 DB 가 판정한다 */
export type ContentTools = {
  importContent(input: ImportContentInput): Promise<ContentResult<ContentImportReport>>;
  importKeywords(input: KeywordsImportInput): Promise<ContentResult<KeywordsImportReport>>;
  exportContent(input: { kind: ContentKind; subjectId: string; format: "md" | "json" }): Promise<ContentResult<ContentExport>>;
};

export type ToolContext = {
  user: CurrentUser;
  access: AccessTools;
  catalog: CatalogApi;
  learning: LearningApi;
  knowledge: KnowledgeApi;
  curriculum: ContentTools;
  appHost: string;
};

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/**
 * 도구 성격 힌트 (MCP 의 ToolAnnotations 와 같은 모양, title 제외). 클라이언트가 읽기/쓰기를 가르는 기준 — ChatGPT 는 readOnlyHint 가 없으면 쓰기로 보고
 * 일부 요금제에서 도구를 숨긴다. 보안 판단에는 쓰지 않는다 (권한은 RLS 가 정한다).
 */
export type ToolHints = { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
/** 읽기만 하는 도구 */
export const READ_ONLY: ToolHints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** 쓰기 도구: 같은 입력을 다시 보내도 결과가 같은가(idempotent), 기존 데이터를 바꾸거나 지울 수 있는가(destructive) */
export const WRITE = (o: { destructive: boolean; idempotent: boolean }): ToolHints => ({ readOnlyHint: false, destructiveHint: o.destructive, idempotentHint: o.idempotent, openWorldHint: false });

export type ToolDef<S extends z.ZodObject<z.ZodRawShape>> = {
  name: string;
  title: string;
  description: string;
  annotations: ToolHints;
  inputSchema: S;
  // 메서드 문법: 서로 다른 입력 타입의 도구를 한 배열(AnyToolDef[])에 담기 위해 (양방향 호환)
  run(ctx: ToolContext, args: z.output<S>): Promise<ToolResult>;
};
export type AnyToolDef = ToolDef<z.ZodObject<z.ZodRawShape>>;

/** 설명 끝에 도구 판(TOOL_VERSION_TAG)을 붙인다 — 도구마다 손으로 쓰지 않는다 */
const defineTool = <S extends z.ZodObject<z.ZodRawShape>>(def: ToolDef<S>): ToolDef<S> => ({ ...def, description: `${def.description} ${TOOL_VERSION_TAG}` });

export const text = (s: string): ToolResult => ({ content: [{ type: "text", text: s }] });
export const json = (v: unknown): ToolResult => text(JSON.stringify(v, null, 2));
export const fail = (msg: string): ToolResult => ({ content: [{ type: "text", text: msg }], isError: true });

/**
 * 응답 끝 판 한 줄. 스스로 설명한다 — 낡은 클라이언트는 새 지시문·설명을 캐시하지 않았으므로(2.9.0 이하는 도구 판도 없다) 이 줄만 보고도 판단하게.
 */
export const SERVER_VERSION_LINE = `server_version: ${SERVER_VERSION} — 도구 설명 끝의 "(도구 판 …)" 이 이 값과 다르거나 없으면 도구 목록이 낡은 것입니다. 사용자에게 커넥터의 도구 목록 새로고침(Claude: Refresh tools list / ChatGPT: 커넥터 Refresh) 뒤 새 대화를 열라고 알려 주세요.`;

/**
 * 도구 처리기가 돌려준 응답(인증 실패·시간 초과 포함) 끝에 판 한 줄을 따로 덧붙인다 (register.ts 가 감싼다). 첫 content(JSON 객체·배열·문서)는
 * 글자 그대로 두어 배열·마크다운 응답의 모양과 기존 파서가 깨지지 않게 한다.
 */
export const withServerVersion = (r: ToolResult): ToolResult => ({ ...r, content: [...r.content, { type: "text", text: SERVER_VERSION_LINE }] });

/** 앱 주소를 만드는 한 곳. 과목 화면 경로는 subjectAppPath(앱의 키워드 주소 함수)로 만든다 (주소 2/4) */
const appUrl = (ctx: ToolContext, path: string): string => `https://${ctx.appHost}${path}`;

const SUBJECT_MISSING = "과목을 찾을 수 없거나 볼 권한이 없습니다.";

// ---- 형 변환 (Catalog camelCase → 내보내기 v2 snake_case) ----

const toExportUnit = (u: Unit): ExportUnit => ({ id: u.id, no: u.no, title: u.title, parent_id: u.parentId });

const toExportQuestion = (q: Question): ExportQuestion => ({
  id: q.id,
  unit_id: q.unitId,
  ord: q.ord,
  prompt: q.prompt,
  correct_choice: q.correctChoice,
  topic: q.topic,
  difficulty: q.difficulty,
  trap_types: q.trapTypes,
  tags: q.tags,
  explanation: q.explanation,
  hint: q.hint,
  source_quote: q.sourceQuote,
  source_page: q.sourcePage,
  format: q.format,
  needs_review: q.needsReview,
  // 정답 표시는 선지에 실어 넘기고(MA19), 응답의 correct_choice·correct_choices 는 내보내기가 여기서 계산한다 (§5.4)
  choices: q.choices.map((c) => ({ ord: c.ord, text: c.text, explanation: c.explanation, ...(c.isCorrect === undefined ? {} : { is_correct: c.isCorrect }) })),
});

const statMap = (stats: QuestionStat[]) => new Map(stats.map((s) => [s.questionId, s]));

/** 과목 키워드 경로. 대분류는 한 번 읽은 목록에서 찾는다(행마다 조회하지 않는다). 대분류가 있는데 못 찾으면 지어내지 않고 null */
const categoryMap = (cats: Category[]) => new Map(cats.map((c) => [c.id, c]));
const pathOfSubject = (s: Subject, cats: Map<string, Category>): string | null => subjectSlugPath(s.slug, s.categoryId ? (cats.get(s.categoryId) ?? { slug: null }) : null);
/** 대분류 목록. 경로는 덧붙는 칸이라 읽기에 실패해도 도구는 계속한다(경로만 null) */
const categoriesOrNone = (ctx: ToolContext): Promise<Category[]> => ctx.catalog.listCategories().catch(() => []);
/**
 * 앱의 과목 화면 경로 (키워드 주소 `/learn/<모드>/<대분류 | etc>/<과목>[/rest]`, 키워드가 빈 칸은 id). 대분류가 있을 때만 대분류를 읽는다.
 * 과목을 못 읽으면 옛 id 경로 — 앱이 지금 주소로 넘기거나(읽을 수 있는 사람) 404 를 보인다
 */
const subjectAppPath = async (ctx: ToolContext, mode: "practice" | "exam" | "roadmap" | "summary", subjectId: string, ...rest: string[]): Promise<string> => {
  const s = await Promise.resolve()
    .then(() => ctx.catalog.getSubject(subjectId))
    .catch(() => null);
  if (!s) return [`/learn/${mode}`, encodeURIComponent(subjectId), ...rest].join("/");
  const cat = s.categoryId ? categoryMap(await categoriesOrNone(ctx)).get(s.categoryId) : undefined;
  return subjectHref(mode, subjectAddress(s, cat?.slug), ...rest);
};
/** 과목 하나의 경로: 대분류가 있을 때만 대분류를 읽는다 */
const subjectPathOf = async (ctx: ToolContext, s: Subject): Promise<string | null> => pathOfSubject(s, s.categoryId ? categoryMap(await categoriesOrNone(ctx)) : new Map());

// ---- 도구 ----

const listSubjects = defineTool({
  name: "list_subjects",
  annotations: READ_ONLY,
  title: "과목 목록",
  description:
    "내가 볼 수 있는 과목과 문항 수(subjects). 다른 도구의 subject_id 는 여기서 얻는다. 과목마다 주소 키워드 slug, 대분류 category({name, slug} 또는 null), path(과목의 키워드 경로 \"<대분류 키워드>/<과목 키워드>\", 대분류 없으면 etc, 키워드가 비면 null — 주소가 아니니 URL 을 만들지 않는다). 서버 정보(server_version, tool_count, tool_names)도 함께 돌려준다 — server_version 이 이 설명 끝의 도구 판과 다르거나 도구 판이 없거나 지금 보이는 도구 수와 tool_count 가 다르면 도구 목록이 낡은 것이다 — 먼저 커넥터 설정에서 도구 목록 새로고침(Claude: Refresh tools list, ChatGPT: 커넥터의 Refresh)을 하고 새 대화를 연다. 그래도 옛 목록이면 그때 커넥터를 제거하고 다시 추가한다. (응답 형식 v2)",
  inputSchema: z.object({}),
  async run(ctx) {
    // 문항 수는 과목 수와 상관없이 조회 한 번 (과목마다 RPC 를 부르면 58개가 한꺼번에 나갔다, 2026-12-26 성능 점검)
    // 대분류도 조회 한 번 (RLS: 읽을 수 있는 과목이 든 대분류만 보인다)
    const [subjects, counts, categories] = await Promise.all([ctx.catalog.listSubjects(), ctx.catalog.questionCountsBySubject(), categoriesOrNone(ctx)]);
    const cats = categoryMap(categories);
    const rows = subjects
      .map((s) => {
        const c = s.categoryId ? cats.get(s.categoryId) : undefined;
        return { id: s.id, name: s.name, visibility: s.visibility, question_count: counts.get(s.id) ?? 0, slug: s.slug ?? null, category: c ? { name: c.name, slug: c.slug ?? null } : null, path: pathOfSubject(s, cats) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
    return json({ ...serverInfo(), subjects: rows });
  },
});

const listUnits = defineTool({
  name: "list_units",
  annotations: READ_ONLY,
  title: "단원 트리",
  description: "과목의 단원 트리. 단원마다 경로(path), 주소 키워드 slug 와 그 경로 slug_path(최상위부터, 비면 null 자리), 문항 수, 우선순위, 내 회독별 점수(round_scores: k번째 풀이에서 n개 중 correct개). (응답 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid() }),
  async run(ctx, { subject_id }) {
    const [units, counts, scores] = await Promise.all([ctx.catalog.listUnits(subject_id), ctx.catalog.questionCountsByUnit(subject_id), ctx.learning.unitRoundScores(subject_id)]);
    const rounds = new Map<string, { round: number; n: number; correct: number }[]>();
    for (const r of scores) {
      const k = r.unitId ?? "";
      rounds.set(k, [...(rounds.get(k) ?? []), { round: r.roundNo, n: r.n, correct: r.nCorrect }]);
    }
    const rows = units
      .map((u) => ({
        id: u.id,
        parent_id: u.parentId,
        no: u.no,
        title: u.title,
        path: unitPathOf(units, u.id),
        slug: u.slug ?? null,
        slug_path: unitSlugPathOf(units, u.id),
        priority: u.priority,
        question_count: counts.get(u.id) ?? 0,
        round_scores: (rounds.get(u.id) ?? []).sort((a, b) => a.round - b.round),
      }))
      .sort((a, b) => a.path.join("/").localeCompare(b.path.join("/"), "ko"));
    return json(rows);
  },
});

const listQuestions = defineTool({
  name: "list_questions",
  annotations: READ_ONLY,
  title: "문항 목록",
  description:
    "문항 원문(질문·선지·정답·해설·근거)과 내 기록(my_record). filter: all | unsolved(안 푼 것) | wrong(틀림) | repeat(2회 이상 틀림) | confused(헷갈림) | saved(직접 저장) | weak(틀림·헷갈림·저장 중 하나). unit_id 를 주면 그 단원과 하위 단원만. 많이 틀린 순. 개념 확인 문항(레슨 안 확인용)도 기본으로 들어가고 include_check=false 면 뺀다. format=markdown 은 문항 마크다운 문서(고쳐서 import_questions 의 markdown 으로 그대로 다시 넣을 수 있다) + 끝에 '## 풀이 기록' 절. (응답 형식 v2: 저장함 내보내기와 같은 문항 모양)",
  inputSchema: z.object({
    subject_id: z.string().uuid(),
    unit_id: z.string().uuid().optional(),
    filter: z.enum(LEARNING_FILTERS).default("all"),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
    format: z.enum(["json", "markdown"]).default("json"),
    include_check: z.boolean().default(true).describe("개념 확인 문항도 포함 (기본 true, false 면 뺌)"),
  }),
  async run(ctx, { subject_id, unit_id, filter, limit, offset, format, include_check }) {
    // 조회 오류(allRows 가 던진다)를 예외로 올리지 않고 도구 오류로 돌려준다
    try {
      const [subject, units, idsR, stats] = await Promise.all([
        ctx.catalog.getSubject(subject_id),
        ctx.catalog.listUnits(subject_id),
        ctx.learning.savedBoxIds(subject_id, filter, { unitId: unit_id ?? null, includeCheck: include_check }),
        ctx.learning.questionStats(subject_id),
      ]);
      if (!subject) return fail(SUBJECT_MISSING);
      if (!idsR.ok) return fail(idsR.error);
      const ids = idsR.data;
      const total = ids.length;
      const page = ids.slice(offset, offset + limit);
      const [questions, notes] = await Promise.all([ctx.catalog.questionsByIds(page), ctx.learning.notesFor(page)]);
      const byId = statMap(stats);
      const rows: ExportRow[] = questions.map((q) => ({ q: toExportQuestion(q), r: recordFromStat(byId.get(q.id), notes.get(q.id) ?? null) }));
      const built = buildSavedExport({ subjectName: subject.name, exportedAt: new Date().toISOString(), filterLabel: filter === "all" ? null : filter, units: units.map(toExportUnit), rows }, questionDocWriter);
      if (format === "markdown") return text(`total=${total} offset=${offset} returned=${rows.length}\n\n${built.markdown}`);
      const j = built.json as { questions: unknown[] };
      return json({ total, offset, returned: rows.length, subject_path: await subjectPathOf(ctx, subject), questions: j.questions });
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  },
});

const getQuestion = defineTool({
  name: "get_question",
  annotations: READ_ONLY,
  title: "문항 하나",
  description: "문항 id 로 원문과 내 기록을 본다. format=markdown 은 문항 마크다운 문서(list_questions 의 markdown 과 같은 모양). (응답 형식 v2)",
  inputSchema: z.object({ question_id: z.string().uuid(), format: z.enum(["json", "markdown"]).default("json") }),
  async run(ctx, { question_id, format }) {
    const [q] = await ctx.catalog.questionsByIds([question_id]);
    if (!q) return fail("문항을 찾을 수 없거나 볼 권한이 없습니다.");
    const [subject, units, stats, notes] = await Promise.all([ctx.catalog.getSubject(q.subjectId), ctx.catalog.listUnits(q.subjectId), ctx.learning.questionStats(q.subjectId), ctx.learning.notesFor([question_id])]);
    const row: ExportRow = { q: toExportQuestion(q), r: recordFromStat(statMap(stats).get(question_id), notes.get(question_id) ?? null) };
    if (format === "markdown")
      return text(buildSavedExport({ subjectName: subject?.name ?? "", exportedAt: new Date().toISOString(), filterLabel: null, units: units.map(toExportUnit), rows: [row] }, questionDocWriter).markdown);
    return json({ id: q.id, ...exportQuestionJson(subject?.name ?? "", units.map(toExportUnit), row), subject_path: subject ? await subjectPathOf(ctx, subject) : null });
  },
});

const searchQuestions = defineTool({
  name: "search_questions",
  annotations: READ_ONLY,
  title: "문항 검색",
  description: "질문문·해설에서 글자 검색. 새 문항을 내기 전 중복 확인용. 개념 확인 문항도 기본으로 포함하고 include_check=false 면 뺀다. (응답 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid(), query: z.string().min(2).max(200), limit: z.number().int().min(1).max(50).default(20), include_check: z.boolean().default(true) }),
  async run(ctx, { subject_id, query, limit, include_check }) {
    const [hits, units] = await Promise.all([ctx.catalog.searchQuestions(subject_id, query, limit, include_check), ctx.catalog.listUnits(subject_id)]);
    return json(hits.map((q) => ({ id: q.id, unit_path: unitPathOf(units, q.unitId), no: q.ord, prompt: q.prompt, topic: q.topic })));
  },
});

const getLearningSummary = defineTool({
  name: "get_learning_summary",
  annotations: READ_ONLY,
  title: "학습 기록 분석 자료",
  description: "출제·분석용 Markdown. 단원별 오답 표와 약한 문항(틀림·헷갈림·저장)을 많이 틀린 순으로 담는다. 앱의 '저장함 내보내기'와 같은 내용. 개념 확인 문항도 기본으로 범위·약한 문항에 포함하고 include_check=false 면 뺀다. (응답 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid(), unit_id: z.string().uuid().optional(), top: z.number().int().min(1).max(300).default(60), include_check: z.boolean().default(true) }),
  async run(ctx, { subject_id, unit_id, top, include_check }) {
    const r = await ctx.learning.learningSummary(subject_id, unit_id ?? null, top, include_check);
    return r.ok ? text(r.data) : fail(r.error);
  },
});

const getAuthoringGuide = defineTool({
  name: "get_authoring_guide",
  annotations: READ_ONLY,
  title: "출제 형식 안내",
  description: "새 문항을 만들 때 지켜야 할 형식(JSON, 또는 노션·옵시디언에서 쓴 그대로 보내는 문항 마크다운 문서)과 규칙, 그리고 과목의 기존 단원 경로 목록. 끝에 레슨(mcquiz-lesson v1)·키워드 요약(mcquiz-summary v1) 문서 형식도 있다. 출제·반입 전에 한 번 읽는다. (반입 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid().optional() }),
  async run(ctx, { subject_id }) {
    return text((await ctx.catalog.authoringGuide(subject_id)) + contentGuide({ lesson: LESSON_FORMAT, summary: SUMMARY_FORMAT }));
  },
});

// zod 상한(500)은 터무니없는 입력을 막는 안전장치. 실제 상한(IMPORT_BATCH_LIMIT)은 run 에서 한국어 안내와 함께 거부한다
const questionList = z.array(z.record(z.string(), z.unknown())).min(1).max(500);
/** 반입 JSON v2 `{ format: "mcquiz-questions", version: 2, questions: [...] }` 또는 v1 (문항 배열 그대로) */
const importInput = z.union([
  questionList,
  z.object({ format: z.literal("mcquiz-questions").optional(), version: z.number().int().optional(), questions: questionList }),
]);

const importQuestions = defineTool({
  name: "import_questions",
  annotations: WRITE({ destructive: true, idempotent: false }),
  title: "문항 넣기",
  description:
    `문항을 과목에 넣는다 (관리자만). 둘 중 하나로 보낸다: questions = 문항 JSON 배열(v1) 또는 { format: \"mcquiz-questions\", version: 2, questions: [...] } (v2) — 각 문항의 subject 와 unit_path 로 과목·단원이 정해진다. 또는 markdown = 문항 마크다운 문서(노션·옵시디언에서 쓴 그대로, get_authoring_guide 참고) + subject_id(list_subjects 로 id 를 먼저 얻는다) — 단원은 문서의 '## 단원 > 소단원' 줄로 정해진다. 둘 다 보내면 오류. mode=check 는 형식 검사·중복 확인 결과만 돌려주고 아무것도 바꾸지 않는다(문서 오류는 problems 에 '#문항번호: N번째 줄: …'). mode=commit 은 실제로 넣는다. 항상 check 를 먼저 하라. 한 번에 ${IMPORT_BATCH_LIMIT}문항까지 — 더 많으면 나눠서 여러 번 check→commit 한다 (넘으면 check·commit 모두 아무것도 하지 않고 오류). 없는 소단원은 만들어진다. 같은 단원·같은 질문문이면 덮어쓰는데, 보내지 않은 선택 항목(JSON 에 키가 없는 hint·topic·tags·trap_types·source_quote·source_page·points·difficulty, 문서의 메타에 없는 항목)은 기존 값을 그대로 둔다 (null 을 보내면 지운다).`,
  inputSchema: z.object({
    questions: importInput.optional(),
    markdown: z.string().min(1).max(2_000_000).optional().describe("문항 마크다운 문서 (questions 대신). subject_id 가 필요하다"),
    subject_id: z.string().uuid().optional().describe("markdown 으로 넣을 과목의 id — list_subjects 로 id 를 먼저 얻는다. questions(JSON) 는 문항마다 subject 를 쓴다"),
    mode: z.enum(["check", "commit"]).default("check"),
    set_title: z.string().max(120).optional(),
  }),
  async run(ctx, { questions, markdown, subject_id, mode, set_title }) {
    if (!ctx.user.isAdmin) return fail("문항 넣기는 관리자 계정만 할 수 있습니다.");
    if (questions !== undefined && markdown !== undefined) return fail("questions(JSON) 와 markdown(문서) 중 하나만 보내세요. 아무것도 저장하지 않았습니다.");
    if (questions === undefined && markdown === undefined) return fail("questions(JSON 문항 배열) 또는 markdown(문항 마크다운 문서) 중 하나가 필요합니다.");
    if (markdown !== undefined && !subject_id) return fail("markdown 으로 넣을 때는 subject_id(list_subjects 의 id)가 필요합니다. 문서의 # 과목 줄은 쓰지 않습니다.");
    if (markdown !== undefined) {
      // S6. 상한을 넘는 문서는 상한 + 1 번째 문항에서 읽기를 멈춘다 (큰 문서를 끝까지 파싱하지 않는다)
      const doc = parseQuestionDoc(markdown, { maxQuestions: IMPORT_BATCH_LIMIT });
      if (doc.error) return fail(`${doc.error} (한 번에 ${IMPORT_BATCH_LIMIT}문항씩 check → commit) 아무것도 저장하지 않았습니다.`);
    }
    const count = markdown !== undefined ? 0 : Array.isArray(questions) ? questions.length : questions!.questions.length;
    if (count > IMPORT_BATCH_LIMIT) return fail(`${count}문항은 한 번에 ${IMPORT_BATCH_LIMIT}개까지. 나눠 보내세요 (예: ${IMPORT_BATCH_LIMIT}문항씩 ${Math.ceil(count / IMPORT_BATCH_LIMIT)}번 check → commit). 아무것도 저장하지 않았습니다.`);
    const input =
      markdown !== undefined
        ? { markdown, subjectId: subject_id, mode, setTitle: set_title }
        : { questions: Array.isArray(questions) ? questions : questions!.questions, mode, setTitle: set_title, ...(subject_id ? { subjectId: subject_id } : {}) };
    const r = await ctx.catalog.importQuestions(input);
    return r.ok ? json(r.data) : fail(r.error);
  },
});

// ---- 자료(RAG) ----

const listSources = defineTool({
  name: "list_sources",
  annotations: READ_ONLY,
  title: "자료 목록",
  description: "과목에 올라온 자료(스크립트·노트·책·문서)와 조각 수, 임베딩 여부. 어떤 원자료가 있는지 먼저 볼 때. (응답 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid(), unit_id: z.string().uuid().optional() }),
  async run(ctx, { subject_id, unit_id }) {
    const [sources, units] = await Promise.all([ctx.knowledge.listSources(subject_id, unit_id ?? null), ctx.catalog.listUnits(subject_id)]);
    return json(
      sources.map((s) => ({
        id: s.id,
        title: s.title,
        kind: s.kind,
        url: s.url,
        unit_path: unitPathOf(units, s.unitId),
        page_range: s.pageRange,
        chunks: s.chunkCount ?? null,
        embedded: s.embeddedCount ?? null,
      })),
    );
  },
});

const searchSources = defineTool({
  name: "search_sources",
  // 읽기 전용이지만 임베딩이 켜진 과목에서는 질의 글을 임베딩 제공자(OpenAI)로 보낸다 → 외부와 닿는 도구 (openWorldHint)
  annotations: { ...READ_ONLY, openWorldHint: true },
  title: "자료 검색 (RAG)",
  description:
    "질문·주제어로 과목 자료에서 관련 조각을 찾는다. 임베딩이 있는 과목은 벡터+키워드 하이브리드, 없으면 키워드. 출제 근거·해설 근거를 찾을 때 먼저 쓴다. 결과의 app_link 는 앱의 원문 보기 주소, url 은 원 출처. (응답 형식 v2)",
  inputSchema: z.object({
    subject_id: z.string().uuid(),
    query: z.string().min(2).max(1000).describe("자연어 질문이나 주제어. 한국어·영어 모두 가능"),
    unit_id: z.string().uuid().optional().describe("이 단원 안에서 먼저 찾고, 모자라면 과목 전체"),
    limit: z.number().int().min(1).max(30).default(8),
  }),
  async run(ctx, { subject_id, query, unit_id, limit }) {
    const [hits, units] = await Promise.all([ctx.knowledge.searchSources({ subjectId: subject_id, query, unitIds: unit_id ? [unit_id] : null, limit }), ctx.catalog.listUnits(subject_id)]);
    return json({
      mode: hits.some((h) => h.vecRank !== null || h.kwRank !== null) ? "hybrid" : "keyword",
      results: hits.map((h) => ({
        chunk_id: h.id,
        source_id: h.sourceId,
        source_title: h.sourceTitle,
        kind: h.kind,
        url: h.sourceUrl,
        unit_path: unitPathOf(units, h.unitId),
        page: h.page,
        heading: h.heading,
        label: h.label,
        score: h.score,
        vec_rank: h.vecRank,
        kw_rank: h.kwRank,
        content: h.content,
        app_link: appUrl(ctx, `/sources/${h.sourceId}?chunk=${h.id}`),
      })),
    });
  },
});

const getSource = defineTool({
  name: "get_source",
  annotations: READ_ONLY,
  title: "자료 원문 읽기",
  description: "자료 하나의 조각을 순서대로 읽는다 (검색으로 찾은 조각의 앞뒤 맥락, 또는 문서 전체). 한 번에 최대 40조각. (응답 형식 v2)",
  inputSchema: z.object({
    source_id: z.string().uuid(),
    from_ord: z.number().int().min(1).default(1).describe("시작 조각 번호 (1부터)"),
    count: z.number().int().min(1).max(40).default(20),
  }),
  async run(ctx, { source_id, from_ord, count }) {
    const s = await ctx.knowledge.getSource(source_id);
    if (!s) return fail("자료를 찾을 수 없거나 볼 권한이 없습니다.");
    const [{ chunks, total, nextOrd }, units] = await Promise.all([ctx.knowledge.readChunks(source_id, from_ord, count), ctx.catalog.listUnits(s.subjectId)]);
    return json({
      source: { id: s.id, title: s.title, kind: s.kind, url: s.url, unit_path: unitPathOf(units, s.unitId), page_range: s.pageRange, total_chunks: total },
      from_ord,
      next_ord: nextOrd,
      chunks: chunks.map((c) => ({ ord: c.ord, page: c.page, heading: c.heading, content: c.content })),
    });
  },
});

/** 이름으로 찾는 도구 (테스트·문서용) */
/** create_subject 제한: 최근 1시간에 만들어진 과목 수 (AI 가 폭주해 과목을 양산하지 못하게 — D-019) */
export const SUBJECT_CREATE_LIMIT_PER_HOUR = 5;

const createSubjectTool = defineTool({
  name: "create_subject",
  annotations: WRITE({ destructive: false, idempotent: true }),
  title: "과목 만들기",
  description: `새 과목을 만든다 (관리자만). 같은 이름이 이미 있으면 그 과목을 돌려준다. 1시간에 ${SUBJECT_CREATE_LIMIT_PER_HOUR}개까지. visibility: public(로그인 사용자 모두) / restricted(멤버만 — grant_member 로 추가). (응답 형식 v2)`,
  inputSchema: z.object({
    name: z.string().min(1).max(80).describe("과목 이름 (docs/glossary 의 과목 이름 규칙: 영어 과정은 영어 표기)"),
    visibility: z.enum(["public", "restricted"]).default("restricted"),
  }),
  async run(ctx, { name, visibility }) {
    if (!ctx.user.isAdmin) return fail("과목 만들기는 관리자 계정만 할 수 있습니다.");
    const existing = await ctx.catalog.listSubjects();
    const same = existing.find((s) => s.name.trim() === name.trim());
    if (same) return json({ id: same.id, name: same.name, visibility: same.visibility, created: false, note: "같은 이름의 과목이 이미 있어 그것을 돌려줍니다." });
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = existing.filter((s) => new Date(s.createdAt).getTime() > hourAgo).length;
    if (recent >= SUBJECT_CREATE_LIMIT_PER_HOUR) return fail(`최근 1시간에 과목을 ${recent}개 만들었습니다. 한 시간에 ${SUBJECT_CREATE_LIMIT_PER_HOUR}개까지만 만들 수 있습니다.`);
    const r = await ctx.catalog.createSubject(name.trim(), visibility);
    if (!r.ok) {
      // 같은 이름이 동시에 만들어졌으면(unique 위반) 기존 과목을 돌려준다 — "같은 이름이면 기존 반환" 계약 유지
      const again = (await ctx.catalog.listSubjects()).find((s) => s.name.trim() === name.trim());
      if (again) return json({ id: again.id, name: again.name, visibility: again.visibility, created: false, note: "같은 이름의 과목이 이미 있어 그것을 돌려줍니다." });
      return fail(r.error);
    }
    return json({ id: r.data.id, name: r.data.name, visibility: r.data.visibility, created: true, next: visibility === "restricted" ? "grant_member 로 볼 수 있는 사용자를 추가하세요." : "로그인한 모든 사용자가 볼 수 있습니다." });
  },
});

const grantMemberTool = defineTool({
  name: "grant_member",
  annotations: WRITE({ destructive: false, idempotent: true }),
  title: "과목 멤버 추가",
  description: "제한(restricted) 과목을 볼 수 있는 사용자를 이메일로 추가한다 (관리자만). 그 이메일로 먼저 가입돼 있어야 한다. (응답 형식 v2)",
  inputSchema: z.object({ subject_id: z.string().uuid(), email: z.string().email() }),
  async run(ctx, { subject_id, email }) {
    if (!ctx.user.isAdmin) return fail("멤버 추가는 관리자 계정만 할 수 있습니다.");
    const r = await ctx.access.grantMember(subject_id, email);
    return r.ok ? json({ subject_id, user_id: r.data.userId, email }) : fail(r.error);
  },
});

// ---- 레슨·키워드 요약 (Curriculum) ----

const toSnake = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(toSnake) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), toSnake(x)])) : v;

const docSize = (d: string | Record<string, unknown>): number => {
  try {
    return byteLength(typeof d === "string" ? d : JSON.stringify(d));
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};

const CHECK_CONCURRENCY = 4;
const PARTIAL_NOTE = "일부 문서가 실패했습니다. 실패한 문서만 고쳐 다시 보내세요 (이미 저장된 문서를 다시 보내면 version 이 오르고 학습자 진도가 잘릴 수 있습니다).";

// ---- 종류(kind)별 처리표: 종류를 더하려면 여기에 한 줄 (이름·개수는 그대로, 서버 배포만) ----

const outcomeOf = (o: KindOutcome): ToolResult =>
  o.ok ? (o.partial ? { ...json(o.body), isError: true } : json(o.body)) : o.body !== undefined ? { ...json({ ...(o.body as object), note: o.error }), isError: true } : fail(o.error);

/** lesson·summary: Curriculum 에 위임 (기존 동작 그대로) */
const curriculumImport = (kind: ContentKind) => async (ctx: ToolContext, a: KindArgs): Promise<ToolResult> => {
  const { documents, subjectId: subject_id, mode } = a;
  const one = (d: Doc, m: "check" | "commit"): Promise<ContentResult<ContentImportReport>> =>
    ctx.curriculum.importContent({ kind, mode: m, subjectId: subject_id ?? null, ...(typeof d === "string" ? { text: d } : { content: d }) });
  // 문서마다 DB 를 여러 번 부르므로 한꺼번에 쏘지 않고 4편씩 묶어 돌린다
  const checked: ContentResult<ContentImportReport>[] = [];
  for (let i = 0; i < documents.length; i += CHECK_CONCURRENCY) checked.push(...(await Promise.all(documents.slice(i, i + CHECK_CONCURRENCY).map((d) => one(d, "check")))));
  const bad = checked.flatMap((r, i) => (r.ok ? [] : [{ index: i + 1, error: r.error }]));
  if (bad.length) return { ...json({ mode, saved: 0, problems: bad, note: "검사에서 틀린 문서가 있어 아무것도 저장하지 않았습니다." }), isError: true };
  if (mode === "check") return json({ mode, saved: 0, results: checked.map((r, i) => ({ index: i + 1, report: r.ok ? toSnake(r.data) : null })) });
  const results: { index: number; ok: boolean; report?: unknown; error?: string }[] = [];
  for (let i = 0; i < documents.length; i++) {
    const r = await one(documents[i], "commit");
    results.push(r.ok ? { index: i + 1, ok: true, report: toSnake(r.data) } : { index: i + 1, ok: false, error: r.error });
  }
  const saved = results.filter((r) => r.ok).length;
  const out = json({ mode, saved, failed: results.length - saved, ...(saved < results.length ? { note: PARTIAL_NOTE } : {}), results });
  return saved === results.length ? out : { ...out, isError: true };
};

type ImportHandler = (ctx: ToolContext, a: KindArgs) => Promise<ToolResult>;
/** keywords: 단원 단위 키워드 교체. 여러 문서를 합쳐 한 번에 저장한다 (Curriculum 이 합치고 updated_at 으로 동시 수정을 막는다) */
const keywordsImport: ImportHandler = async (ctx, a) => {
  const r = await ctx.curriculum.importKeywords({ mode: a.mode, subjectId: a.subjectId, documents: a.documents.map((d) => (typeof d === "string" ? { text: d } : { content: d })) });
  if (!r.ok) return { ...json({ mode: a.mode, saved: 0, problems: r.error.split("\n"), ...(r.code === "conflict" ? { conflict: true } : {}), note: "아무것도 저장하지 않았습니다." }), isError: true };
  return json({ mode: a.mode, saved: a.mode === "commit" ? r.data.units.length : 0, ...(toSnake(r.data) as object) });
};

const IMPORT_KINDS: Record<string, ImportHandler> = {
  lesson: curriculumImport("lesson"),
  summary: curriculumImport("summary"),
  unit: async (ctx, a) => outcomeOf(await importUnits(ctx, a)),
  source: async (ctx, a) => outcomeOf(await importSources(ctx, a)),
  keywords: keywordsImport,
};
/** export_content 에서 레슨·요약 말고는 꺼내지 않는다 — 안내만 돌려준다 */
const EXPORT_REDIRECT: Record<string, string> = {
  keywords: "kind=keywords 는 꺼내지 않습니다. 키워드는 export_content 의 kind=summary 로 읽으세요.",
  unit: "kind=unit 은 꺼내지 않습니다. 단원은 list_units(path 포함)로 읽으세요.",
  source: "kind=source 는 꺼내지 않습니다. 자료는 list_sources 로 목록을, get_source 로 조각 원문을 읽으세요.",
};
const CURRICULUM_KINDS = ["lesson", "summary"] as const;
const IMPORT_KIND_NAMES = Object.keys(IMPORT_KINDS);
const kindList = (names: string[]) => names.join(", ");
const unknownKind = (kind: string, names: string[]) => fail(`지원하지 않는 kind ${JSON.stringify(kind.slice(0, 40))} 입니다. 지원하는 kind: ${kindList(names)}. 아무것도 하지 않았습니다.`);
const isOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

const importContentTool = defineTool({
  name: "import_content",
  annotations: WRITE({ destructive: true, idempotent: false }),
  title: "레슨·요약·단원·원자료 넣기",
  description: `학습 내용을 종류(kind)별로 넣는다. 지원 kind: ${kindList(IMPORT_KIND_NAMES)}. 모르는 kind 는 아무것도 하지 않고 목록과 함께 거부한다. lesson(레슨)·summary(키워드 요약) 형식은 get_authoring_guide 끝에 있고, 관리자이거나 자기 개인 과목의 주인만 쓸 수 있다(권한은 DB 가 판정하며 다른 사람 과목은 존재 여부와 상관없이 같은 거부 문구). unit(단원 만들기)·source(원자료 등록)는 관리자만 쓴다. keywords 는 lesson·summary 와 같은 권한이다. documents = 문서 목록(각각 마크다운 문자열 또는 JSON 객체, 최대 ${CONTENT_IMPORT_MAX_DOCS}편, 합계 3MB, 레슨·요약은 한 편 200KB). 문서에 subject_id 가 없으면 subject_id 인자를 쓴다(unit·source 는 인자 필수). mode=check 는 검사만 하고 아무것도 바꾸지 않는다. mode=commit 은 먼저 전부 검사해 하나라도 틀리면 아무것도 저장하지 않고, 통과하면 저장한다. 항상 check 를 먼저 하라. lesson·summary 는 단원을 새로 만들지 않고 문서마다 따로(각자 한 트랜잭션) 저장하며, 일부만 실패하면 실패한 문서만 다시 보내라(이미 저장된 문서를 다시 보내면 version 이 오르고 학습자 진도가 잘릴 수 있다). 같은 단원·트랙의 레슨을 다시 넣으면 갱신된다(version 증가). 요약은 과목·트랙당 한 편을 덮어쓴다. 그림은 지원하지 않는다. kind=keywords: 단원 키워드만 고친다. 문서 한 편 = 단원 하나 이상 (요약 units 항목 모양 { unit_path, keywords: [{term, desc, star, level, source}], wrap_up } 또는 '## 단원 경로' 로 시작하는 요약 마크다운; ★★ 는 level 2). 단원마다 자기 요약 행(단원별 행)에 저장하므로 과목 요약이 커도 단원 행마다 200KB 안에 든다. 보낸 단원의 키워드 목록은 통째로 교체되고(보내지 않은 키워드는 사라진다) wrap_up 은 보냈을 때만 바뀐다(JSON 에서 null 이면, 마크다운에서는 빈 '### 마무리' 면 지움). 알 수 없는 키와 기존 행의 status 는 그대로이고, 없는 단원 행은 문서의 status(기본 published)로 만든다. 과목 요약(kind=summary 로 넣은 전체 요약)의 결론·마무리·다른 단원은 건드리지 않으며, 같은 단원이 그 안에 이미 있으면 화면에 두 번 보이므로 거부한다(반대로 단원별 행이 있는 과목에 kind=summary 를 넣는 것도 거부). 한 호출의 단원은 한 번에 모두 저장되거나 모두 안 되며, 같은 단원이 두 번 나오거나 키워드가 빈 단원이 있으면 거부한다. check 는 단원별 create/replace 와 전후 키워드 수(before/after)를 알려 준다. commit 이 읽은 행을 저장 직전에 다시 확인해 그 사이 바뀌었으면 "다시 check 하세요" 로 막지만, 확인과 저장 사이의 아주 짧은 틈과 check~commit 사이의 변경은 막지 못한다(commit 직전에 다시 check). kind=unit: 문서 = { unit_path: "04 컴파일 > 01 컴파일러" 또는 배열 } 또는 그 경로 문자열. 경로의 없는 단원만 위에서부터 만들고 있으면 그대로 둔다(다시 보내도 결과가 같다). 순서는 보낸 순서(번호가 있으면 번호). kind=source: 문서 = 마크다운 원자료, 머리말에 title(필수)·unit_path(선택, 기존 단원과 맞아야 함)·url(선택). 같은 과목·같은 제목은 기존 자료를 교체한다(check 응답의 action 이 create/replace). 본문에 목차처럼 보이는 줄이 있어도 단원은 만들어지지 않는다. 원자료는 한 번에 10편 이하를 권한다(시간 제한을 넘으면 남은 문서는 건너뛰고 failed 로 알린다). embed=true 일 때만 본문을 임베딩한다(본문이 외부 OpenAI 로 나가고 비용이 든다, 기본 false). 시간 제한 안에서 하고 남은 조각 수를 응답(remaining_chunks)에 적는다. (응답 형식 v2)`,
  inputSchema: z.object({
    kind: z.string().min(1).max(60).describe(`종류. 지원: ${kindList(IMPORT_KIND_NAMES)}`),
    documents: z.array(z.union([z.string().min(1), z.record(z.string(), z.unknown())])).min(1).max(CONTENT_IMPORT_MAX_DOCS),
    subject_id: z.string().uuid().optional().describe("문서에 subject_id 가 없을 때 쓸 과목 id (list_subjects). kind=unit·source 는 필수"),
    mode: z.enum(["check", "commit"]).default("check"),
    embed: z.boolean().optional().describe("kind=source 에서만: true 면 등록 뒤 임베딩(본문이 OpenAI 로 나가고 비용이 듦). 기본 false"),
  }),
  async run(ctx, { kind, documents, subject_id, mode, embed }) {
    if (!isOwn(IMPORT_KINDS, kind)) return unknownKind(kind, IMPORT_KIND_NAMES);
    const total = documents.reduce((n, d) => n + docSize(d), 0);
    if (total > CONTENT_CALL_MAX_BYTES) return fail(`문서 합계가 3MB 를 넘습니다 (지금 ${Math.ceil(total / 1024)}KB). 나눠 보내세요. 아무것도 저장하지 않았습니다.`);
    return IMPORT_KINDS[kind](ctx, { documents, subjectId: subject_id, mode, embed: embed === true });
  },
});

const exportContentTool = defineTool({
  name: "export_content",
  annotations: READ_ONLY,
  title: "레슨·요약 꺼내기",
  description: `과목의 레슨(kind=lesson) 또는 키워드 요약(kind=summary)을 본문만 꺼낸다 (초안 포함, 그림·풀이 기록 없음). 지원 kind: ${kindList([...CURRICULUM_KINDS])}. unit·source 는 꺼내지 않고 list_units·get_source 를 쓰라고 안내하며, 모르는 kind 는 목록과 함께 거부한다. 관리자이거나 자기 개인 과목의 주인만 쓸 수 있고, 그 밖에는 과목이 있든 없든 같은 거부 문구가 나온다. format=md 면 items[].content 가 문서 문자열, json 이면 문서 객체이며 import_content 의 documents 로 그대로 다시 넣을 수 있다. 응답의 print_url 은 브라우저에서 열어 "PDF 로 저장" 하는 인쇄 화면 주소다. 한 번에 본문 합계 3MB 까지 — 넘으면 거부하니 limit·offset 으로 나눠 받는다. (응답 형식 v2)`,
  inputSchema: z.object({
    kind: z.string().min(1).max(60).describe(`종류. 지원: ${kindList([...CURRICULUM_KINDS])}`),
    subject_id: z.string().uuid(),
    format: z.enum(["md", "json"]).default("md"),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  async run(ctx, { kind: rawKind, subject_id, format, offset, limit }) {
    if (isOwn(EXPORT_REDIRECT, rawKind)) return fail(EXPORT_REDIRECT[rawKind]);
    if (!(CURRICULUM_KINDS as readonly string[]).includes(rawKind)) return unknownKind(rawKind, [...CURRICULUM_KINDS]);
    const kind = rawKind as ContentKind;
    const r = await ctx.curriculum.exportContent({ kind, subjectId: subject_id, format });
    if (!r.ok) return fail(r.error);
    const all = r.data.items;
    const items = all.slice(offset, limit === undefined ? undefined : offset + limit);
    const bytes = items.reduce((n, it) => n + docSize(it.content), 0);
    if (bytes > CONTENT_CALL_MAX_BYTES) return fail(`본문 합계가 3MB 를 넘습니다 (${Math.ceil(bytes / 1024)}KB, 문서 ${items.length}편). limit 으로 나눠 받으세요 (전체 ${all.length}편).`);
    const next = offset + items.length;
    return json({
      kind,
      subject_id,
      format,
      print_url: appUrl(ctx, printHref(await subjectAppPath(ctx, kind === "lesson" ? "roadmap" : "summary", subject_id))),
      total_items: all.length,
      offset,
      returned: items.length,
      next_offset: next < all.length ? next : null,
      items: items.map((it) => ({ id: it.id, unit_path: it.unitPath, track: it.track, title: it.title, status: it.status, content: it.content })),
    });
  },
});

export const tools = {
  list_subjects: listSubjects,
  list_units: listUnits,
  list_questions: listQuestions,
  get_question: getQuestion,
  search_questions: searchQuestions,
  get_learning_summary: getLearningSummary,
  get_authoring_guide: getAuthoringGuide,
  import_questions: importQuestions,
  create_subject: createSubjectTool,
  grant_member: grantMemberTool,
  list_sources: listSources,
  search_sources: searchSources,
  get_source: getSource,
  import_content: importContentTool,
  export_content: exportContentTool,
};

export type ToolName = keyof typeof tools;
export const TOOL_NAMES = Object.keys(tools) as ToolName[];
/** 등록 순서대로 15개 (v1 의 11개 + create_subject, grant_member, import_content, export_content) */
export const TOOL_LIST: AnyToolDef[] = Object.values(tools);

/** 서버 정보 (M7): 도구 수·이름은 등록하는 목록(TOOL_LIST) 그대로에서 만든다 */
export function serverInfo(): { server_version: string; tool_count: number; tool_names: string[] } {
  return { server_version: SERVER_VERSION, tool_count: TOOL_LIST.length, tool_names: TOOL_LIST.map((t) => t.name) };
}
