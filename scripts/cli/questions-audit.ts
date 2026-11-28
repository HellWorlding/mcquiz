/**
 * questions audit "<과목>"|--all [--fix-sql <파일>] [--kind broken|lint|code_unfenced] [--limit N]
 *   D-022 문항 본문 점검. service role 로 질문·선지·선지 해설·해설·힌트를 모두 읽어
 *   - broken: 마크다운으로 그리면 글자가 달라지는 항목 (화면 렌더러와 같은 remark 설정으로 판정)
 *   - lint: 닫히지 않은 ``` · 짝 안 맞는 $$ · 구분선 없는 표 · 홀수 개 * · 줄 머리 # · 접히는 공백(whitespace)
 *   - code_unfenced: 코드처럼 보이는데 ``` 울타리가 없는 본문 (목록만, 자동 수정 없음)
 *   를 과목별 건수와 항목(id, 종류, 자리, 첫 80자, 이유)으로 보고한다. 아무것도 바꾸지 않는다.
 *   --fix-sql: broken 문항을 format='plain'(글자 그대로)으로 바꾸는 UPDATE 파일을 쓴다 (실행은 사람이 psql/SQL Editor 로).
 *              code_unfenced·lint 만 있는 문항은 넣지 않는다.
 */
import { writeFileSync } from "node:fs";
import { plainFormatSql, type MarkdownFindingKind } from "@/contexts/catalog";
import { cliDeps, findSubject } from "./_deps";
import { fail, intOption, parseArgs, secs, summary } from "./_io";

export const AUDIT_USAGE = `  questions audit "<과목>"|--all [--fix-sql <파일>] [--kind broken|lint|code_unfenced] [--limit N]`;

const KINDS: MarkdownFindingKind[] = ["broken", "lint", "code_unfenced"];
const KIND_LABEL: Record<MarkdownFindingKind, string> = { broken: "깨짐", lint: "경고", code_unfenced: "코드 울타리 없음" };

export async function runAudit(argv: string[]): Promise<void> {
  const p = parseArgs(argv, ["fix-sql", "kind", "limit"]);
  const all = p.flags.has("all");
  const [subjectName] = p.positional;
  if (!all && !subjectName) fail(`과목 이름 또는 --all 이 필요합니다.\n${AUDIT_USAGE}`);
  if (all && subjectName) fail("과목 이름과 --all 은 함께 쓸 수 없습니다.");
  const kind = p.options.kind as MarkdownFindingKind | undefined;
  if (kind && !KINDS.includes(kind)) fail(`--kind 는 ${KINDS.join(" | ")} 중 하나입니다.`);
  const limit = intOption(p, "limit", 500) ?? 500;
  // --fix-sql= (빈 값)을 "안 씀" 으로 넘기면 SQL 파일이 생긴 줄 알 수 있으므로 오류로 멈춘다 (DB 를 읽기 전에)
  const fixSql = "fix-sql" in p.options ? p.options["fix-sql"].trim() : null;
  if (fixSql === "") fail(`--fix-sql 에 파일 경로가 필요합니다.\n${AUDIT_USAGE}`);

  const cli = await cliDeps({ ai: false });
  const subject = all ? null : await findSubject(cli, subjectName);
  const t0 = Date.now();
  const r = await cli.catalog.auditMarkdown({ subjectId: subject?.id ?? null });
  if (!r.ok) fail(r.error);
  const a = r.data;

  console.log(`본문 점검 (D-022) — ${subject ? `과목 "${subject.name}"` : "전체 과목"}${a.probed ? "" : " · 파서 없음: 경고만"}`);
  console.log("");
  console.log("과목별 (문항 수 · plain 건너뜀 · 깨짐 문항 · 경고만 문항 · 코드 울타리 없음 문항 · 항목 수)");
  for (const s of a.subjects) console.log(`  ${s.subjectName}: ${s.questions} · plain ${s.plain} · 깨짐 ${s.brokenQuestions} · 경고만 ${s.lintOnlyQuestions} · code_unfenced ${s.codeUnfencedQuestions} · 항목 ${s.findings}`);
  if (a.subjects.length === 0) console.log("  (문항 없음)");

  const shown = a.findings.filter((f) => !kind || f.kind === kind);
  const names = new Map(a.subjects.map((s) => [s.subjectId, s.subjectName]));
  console.log("");
  console.log(`항목${kind ? ` (${kind})` : ""}: ${shown.length}건${shown.length > limit ? ` — 앞 ${limit}건만 (--limit)` : ""}`);
  let lastSubject = "";
  for (const f of shown.slice(0, limit)) {
    if (f.subjectId !== lastSubject) {
      console.log(`  [${names.get(f.subjectId) ?? f.subjectId}]`);
      lastSubject = f.subjectId;
    }
    console.log(`    ${f.questionId}  ${f.kind}(${KIND_LABEL[f.kind]})  ${f.place}  "${f.excerpt}"`);
    console.log(`        이유: ${f.reason}`);
  }

  if (fixSql) {
    const sql = plainFormatSql(a.brokenQuestionIds, [`과목: ${subject?.name ?? "전체"}`, `만든 때: ${new Date().toISOString()}`, "code_unfenced·경고만 있는 문항은 넣지 않았다 (MCP·관리자 화면으로 고친다)"]);
    if (sql === null) fail("문항 id 가 UUID 가 아니어서 SQL 을 만들지 않았습니다.");
    writeFileSync(fixSql, sql);
    console.log("");
    console.log(`SQL 파일: ${fixSql} (format='plain' 전환 ${a.brokenQuestionIds.length}문항, 실행하지 않음)`);
  }

  const n = (k: MarkdownFindingKind) => a.findings.filter((f) => f.kind === k).length;
  summary(`점검 끝: 과목 ${a.subjects.length} · 깨짐 문항 ${a.brokenQuestionIds.length} (항목 ${n("broken")}) · 경고 ${n("lint")} · code_unfenced 문항 ${a.codeUnfencedQuestionIds.length} (${secs(t0)})`);
}
