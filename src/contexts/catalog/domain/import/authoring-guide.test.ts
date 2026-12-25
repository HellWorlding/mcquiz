import { describe, expect, it } from "vitest";
import { AUTHORING_GUIDE } from "./authoring-guide";
import { parseJsonQuestions } from "./parse-json";
import { lintQuestionMarkdown } from "../markdown-lint";
import { parseQuestionDoc } from "./question-doc";

describe("출제 안내 (get_authoring_guide)", () => {
  it("본문 표기 절: 표 구분선·코드 울타리·$$ 수식·행렬·mermaid·raw HTML·이스케이프", () => {
    for (const s of ["## 본문 표기", "|---|---|", "```sql", "$$…$$", "\\begin{pmatrix}", "```mermaid", "raw HTML", "\\*", '"format"']) expect(AUTHORING_GUIDE).toContain(s);
  });
  it("S12 허용 인라인 HTML 절: 속성 없는 <u>·<mark>·<sub>·<sup>·<ins> 만 요소, 나머지는 글자", () => {
    for (const s of ["허용 인라인 HTML", "<u>…</u>", "기본키", "<mark>…</mark>", "<sub>…</sub>", "<sup>…</sup>", "<ins>…</ins>", "속성", "그 밖의 raw HTML"]) expect(AUTHORING_GUIDE).toContain(s);
  });
  it("C8·C9 예시 문항 JSON 은 그대로 읽히고 마크다운 경고가 없다", () => {
    const json = /```json\n([\s\S]*?)\n```\n/.exec(AUTHORING_GUIDE)?.[1];
    expect(json).toBeTruthy();
    const r = parseJsonQuestions(`[${json}]`);
    expect(r.questions).toHaveLength(1);
    const q = r.questions[0];
    expect(q.warnings).toEqual([]);
    expect(q.format).toBe("markdown");
    expect(q.prompt).toContain("|---|---|");
    expect(lintQuestionMarkdown(q)).toEqual([]);
  });
  it("D-023 문항 마크다운 문서 절: 예시 문서는 그대로 읽히고 경고가 없다", () => {
    for (const s of ["## 문항 마크다운 문서", "노션·옵시디언에서 쓴 그대로", "subject_id", "- [x]", "> 메타:", "## 풀이 기록"]) expect(AUTHORING_GUIDE).toContain(s);
    const doc = /````markdown\n([\s\S]*?)\n````\n$/.exec(AUTHORING_GUIDE)?.[1];
    expect(doc).toBeTruthy();
    const r = parseQuestionDoc(doc!);
    expect(r.questions).toHaveLength(1);
    const q = r.questions[0];
    expect(q.warnings).toEqual([]);
    expect(q).toMatchObject({ no: 1, unitPath: ["관계 데이터 모델", "관계 대수"], correct: [2], difficulty: "easy", tags: ["선택 연산"], topic: "선택 연산", hint: "WHERE 조건을 만족하는 행만 남긴다." });
    expect(q.prompt).toContain("```sql");
    expect(q.choices[3].explanation).toBe("조건을 만족하는 행이 있으므로 0 은 아니다.");
    expect(lintQuestionMarkdown(q)).toEqual([]);
  });
  it("복수 정답: 선지 2~10개, correct_choices·answer_count, 문서의 [x] 여러 개와 정답수 대조, 모두 고르시오", () => {
    for (const s of ["2~10개", '"correct_choices": [1, 3]', '"answer_count": 2', "함께 쓰면 오류", "여러 개면 복수 정답", "`정답수 2`", "모두 고르시오", "multi_answer"]) expect(AUTHORING_GUIDE).toContain(s);
    expect(AUTHORING_GUIDE).not.toContain("4~5개. 정답 하나만");
  });
  it("4차 리뷰: 따옴표 안 리터럴 역슬래시는 `\\\\` (예시는 그대로 읽힌다), 블록을 열지 않을 울타리 줄은 `\\~~~`", () => {
    expect(AUTHORING_GUIDE).toContain('글자 그대로의 역슬래시는 `\\\\` (예: `#"C:\\\\temp files"`)');
    expect(AUTHORING_GUIDE).toContain("울타리 줄 `\\~~~`");
    const q = parseQuestionDoc('### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: 태그 #"C:\\\\temp files"\n').questions[0];
    expect(q.tags).toEqual(["C:\\temp files"]);
  });
  it("2차·3차 리뷰: 함정 덮어쓰기 두 경우(모르는 코드만 → 기존 유지, 섞이면 아는 코드로 교체)와 따옴표 안 줄바꿈·탭 표기를 알린다", () => {
    for (const s of ["모르는 코드만 적으면 경고하고 기존 목록을 그대로 두고", "아는 코드와 섞어 적으면 아는 코드만으로 목록을 바꾼다(모르는 코드는 버리고 경고)", "줄바꿈·탭은 `\\n`·`\\t` 로", "앞뒤 공백·줄바꿈은 그대로 남는다"])
      expect(AUTHORING_GUIDE).toContain(s);
  });
});
