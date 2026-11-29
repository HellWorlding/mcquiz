import { describe, expect, it } from "vitest";
import { AUTHORING_GUIDE } from "./authoring-guide";
import { parseJsonQuestions } from "./parse-json";
import { lintQuestionMarkdown } from "../markdown-lint";

describe("출제 안내 (get_authoring_guide)", () => {
  it("본문 표기 절: 표 구분선·코드 울타리·$$ 수식·행렬·mermaid·raw HTML·이스케이프", () => {
    for (const s of ["## 본문 표기", "|---|---|", "```sql", "$$…$$", "\\begin{pmatrix}", "```mermaid", "raw HTML", "\\*", '"format"']) expect(AUTHORING_GUIDE).toContain(s);
  });
  it("C8·C9 예시 문항 JSON 은 그대로 읽히고 마크다운 경고가 없다", () => {
    const json = /```json\n([\s\S]*?)\n```\n$/.exec(AUTHORING_GUIDE)?.[1];
    expect(json).toBeTruthy();
    const r = parseJsonQuestions(`[${json}]`);
    expect(r.questions).toHaveLength(1);
    const q = r.questions[0];
    expect(q.warnings).toEqual([]);
    expect(q.format).toBe("markdown");
    expect(q.prompt).toContain("|---|---|");
    expect(lintQuestionMarkdown(q)).toEqual([]);
  });
});
