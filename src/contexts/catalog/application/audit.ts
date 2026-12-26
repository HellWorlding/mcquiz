import { err, type Result } from "@/shared/result";
import { bodyPlaces, excerpt, lintMarkdown, looksLikeUnfencedCode } from "../domain/markdown-lint";
import { attempt, requireAdmin } from "./guards";
import type { CatalogDeps, QuestionBodies } from "./ports";

/**
 * broken: 마크다운으로 그리면 글자가 달라진다 (markdownProbe 판정) · lint: 글자 규칙 경고 (lintMarkdown)
 * code_unfenced: 코드처럼 보이는데 ``` 울타리가 없다 (looksLikeUnfencedCode). 자동 수정 대상이 아니다 — 목록만
 */
export type MarkdownFindingKind = "broken" | "lint" | "code_unfenced";

export type MarkdownFinding = {
  questionId: string;
  subjectId: string;
  /** "질문" | "선지 n" | "선지 n 해설" | "해설" | "힌트" */
  place: string;
  kind: MarkdownFindingKind;
  /** 본문 앞 80자 (한 줄) */
  excerpt: string;
  reason: string;
};

export type MarkdownAuditSubject = {
  subjectId: string;
  subjectName: string;
  /** 읽은 문항 수 */
  questions: number;
  /** 이미 plain 이라 보지 않은 문항 수 */
  plain: number;
  /** 깨짐이 하나 이상인 문항 수 */
  brokenQuestions: number;
  /** lint 경고만 있는 문항 수 */
  lintOnlyQuestions: number;
  /** 울타리 없는 코드 후보가 있는 문항 수 (broken·lint 와 겹칠 수 있다) */
  codeUnfencedQuestions: number;
  findings: number;
};

export type MarkdownAudit = {
  subjects: MarkdownAuditSubject[];
  findings: MarkdownFinding[];
  /** 깨짐이 하나 이상인 문항 (format='plain' 전환 후보) */
  brokenQuestionIds: string[];
  /** 울타리 없는 코드 후보 문항 (--fix-sql 에 넣지 않는다 — MCP·관리자 화면으로 고친다) */
  codeUnfencedQuestionIds: string[];
  /** markdownProbe 가 있어 깨짐 판정을 했는가 (없으면 lint 만) */
  probed: boolean;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 과목 → 세트(없는 것은 뒤) → 순번 → id. 리포지토리는 id 키셋으로 읽으므로 여기서 정렬한다 */
function bodyOrder(a: QuestionBodies, b: QuestionBodies): number {
  if (a.subjectId !== b.subjectId) return cmp(a.subjectId, b.subjectId);
  if (a.setId !== b.setId) return a.setId === null ? 1 : b.setId === null ? -1 : cmp(a.setId, b.setId);
  return a.ord - b.ord || cmp(a.id, b.id);
}

/**
 * D-022 본문 점검 (관리자). 과목(null 이면 읽을 수 있는 전체)의 모든 질문·선지·선지 해설·해설·힌트에 대해
 * lintMarkdown 경고와 "마크다운으로 해석하면 글자가 달라지는 항목"(markdownProbe)을 모은다. 아무것도 바꾸지 않는다.
 * format 이 이미 plain 인 문항은 글자 그대로 보이므로 보지 않는다.
 */
export async function auditMarkdown(deps: CatalogDeps, input: { subjectId: string | null }): Promise<Result<MarkdownAudit>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  if (input.subjectId !== null && !input.subjectId) return err("과목을 선택하세요.");
  return attempt(async () => {
    const [subjects, loaded] = await Promise.all([deps.subjects.list({ publicOnly: false }), deps.questions.listBodies(input.subjectId)]);
    const rows = [...loaded].sort(bodyOrder);
    const names = new Map(subjects.map((s) => [s.id, s.name]));
    const probe = deps.markdownProbe ?? null;
    const findings: MarkdownFinding[] = [];
    const broken = new Set<string>();
    const lintOnly = new Set<string>();
    const codeUnfenced = new Set<string>();
    const per = new Map<string, MarkdownAuditSubject>();
    const stat = (sid: string) => {
      if (!per.has(sid)) per.set(sid, { subjectId: sid, subjectName: names.get(sid) ?? sid, questions: 0, plain: 0, brokenQuestions: 0, lintOnlyQuestions: 0, codeUnfencedQuestions: 0, findings: 0 });
      return per.get(sid)!;
    };
    for (const q of rows) {
      const s = stat(q.subjectId);
      s.questions++;
      if (q.format === "plain") {
        s.plain++;
        continue;
      }
      let qBroken = false;
      let qLint = false;
      for (const { place, text } of bodyPlaces(q)) {
        const base = { questionId: q.id, subjectId: q.subjectId, place, excerpt: excerpt(text) };
        if (probe) {
          const r = await probe(text);
          if (r.changed) {
            qBroken = true;
            for (const reason of r.reasons.length ? r.reasons : ["글자가 달라짐"]) findings.push({ ...base, kind: "broken", reason });
          }
        }
        for (const w of lintMarkdown(text)) {
          qLint = true;
          findings.push({ ...base, kind: "lint", reason: w });
        }
        if (looksLikeUnfencedCode(text)) {
          codeUnfenced.add(q.id);
          findings.push({ ...base, kind: "code_unfenced", reason: "코드처럼 보이는 줄이 2줄 이상 이어지는데 ``` 울타리가 없음" });
        }
      }
      if (qBroken) broken.add(q.id);
      else if (qLint) lintOnly.add(q.id);
    }
    for (const f of findings) stat(f.subjectId).findings++;
    for (const q of rows) {
      if (broken.has(q.id)) stat(q.subjectId).brokenQuestions++;
      if (lintOnly.has(q.id)) stat(q.subjectId).lintOnlyQuestions++;
      if (codeUnfenced.has(q.id)) stat(q.subjectId).codeUnfencedQuestions++;
    }
    const subjectsOut = [...per.values()].sort((a, b) => a.subjectName.localeCompare(b.subjectName, "ko"));
    return { subjects: subjectsOut, findings, brokenQuestionIds: [...broken], codeUnfencedQuestionIds: [...codeUnfenced], probed: probe !== null };
  });
}
