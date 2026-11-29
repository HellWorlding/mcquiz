import { describe, expect, it } from "vitest";
import { bodyPlaces, excerpt, lintMarkdown, lintQuestionMarkdown, looksLikeUnfencedCode, MARKDOWN_WARNINGS as W, plainFormatSql } from "./markdown-lint";

describe("C9 lintMarkdown", () => {
  it("평범한 글·바른 마크다운은 경고 없음", () => {
    expect(lintMarkdown("")).toEqual([]);
    expect(lintMarkdown("다음 중 옳은 것은? 가격은 $200 이다.")).toEqual([]);
    expect(lintMarkdown("**굵게** 와 *기울임*")).toEqual([]);
    expect(lintMarkdown("| 열 | 값 |\n|---|:--:|\n| a | 1 |")).toEqual([]);
    expect(lintMarkdown("```sql\nSELECT * FROM t;\n```")).toEqual([]);
    expect(lintMarkdown("행렬 $$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$ 의 행렬식")).toEqual([]);
    expect(lintMarkdown("$$\na * b\n$$")).toEqual([]);
    expect(lintMarkdown("```mermaid\ngraph TD\n  A-->B\n```")).toEqual([]);
    expect(lintMarkdown("* 첫째\n* 둘째")).toEqual([]);
    expect(lintMarkdown("글자 \\* 하나")).toEqual([]);
    expect(lintMarkdown("인라인 `a * b` 코드")).toEqual([]);
    expect(lintMarkdown("#해시태그 는 제목 아님")).toEqual([]);
  });

  it("닫히지 않은 코드 울타리", () => {
    expect(lintMarkdown("```sql\nSELECT 1;")).toEqual([W.fence]);
    expect(lintMarkdown("```\na\n```\n```\nb")).toEqual([W.fence]);
    // 더 짧은 울타리로는 닫히지 않는다
    expect(lintMarkdown("````\na\n```")).toEqual([W.fence]);
  });

  it("짝 안 맞는 $$ (코드 안의 $$ 는 세지 않음)", () => {
    expect(lintMarkdown("$$x^2$$ 와 $$y")).toEqual([W.math]);
    expect(lintMarkdown("`$$` 기호")).toEqual([]);
    expect(lintMarkdown("```\n$$\n```")).toEqual([]);
  });

  it("머리 구분선 없는 파이프 표", () => {
    expect(lintMarkdown("| 열 | 값 |\n| a | 1 |")).toEqual([W.table]);
    expect(lintMarkdown("앞 글\n| a | b |\n| c | d |\n뒤 글")).toEqual([W.table]);
    // 한 줄짜리 파이프 줄은 표로 보지 않는다 (화면 자동 보정과 같은 기준)
    expect(lintMarkdown("| a | b |")).toEqual([]);
    // 코드 안의 표 모양은 무시
    expect(lintMarkdown("```\n| a | b |\n| c | d |\n```")).toEqual([]);
  });

  it("한 문단에 홀수 개의 *", () => {
    expect(lintMarkdown("SELECT * FROM emp")).toEqual([W.star]);
    expect(lintMarkdown("a*b*c 와 d*e")).toEqual([W.star]);
    // 문단이 다르면 따로 센다
    expect(lintMarkdown("*a*\n\n*b*")).toEqual([]);
    expect(lintMarkdown("*a\n\nb*")).toEqual([W.star]);
  });

  it("줄 머리 #", () => {
    expect(lintMarkdown("# 제목처럼 보이는 줄")).toEqual([W.heading]);
    expect(lintMarkdown("첫 줄\n## 둘째 줄")).toEqual([W.heading]);
    expect(lintMarkdown("```\n# 주석\n```")).toEqual([]);
  });

  it("여러 경고는 한 번씩", () => {
    expect(lintMarkdown("# a\n# b\nx * y\n```")).toEqual([W.fence, W.heading, W.star]);
    expect(lintMarkdown("# a\n# b\nx * y")).toEqual([W.heading, W.star]);
  });
});

describe("C9 lintQuestionMarkdown", () => {
  it("자리 이름을 붙인다", () => {
    const out = lintQuestionMarkdown({
      prompt: "| a | b |\n| 1 | 2 |",
      choices: [
        { text: "정상", explanation: null },
        { text: "SELECT *", explanation: "# 해설" },
      ],
      explanation: "$$x",
    });
    expect(out).toEqual([`질문: ${W.table}`, `선지 2: ${W.star}`, `선지 2 해설: ${W.heading}`, `해설: ${W.math}`]);
  });
});

describe("plainFormatSql (D-022 점검 --fix-sql)", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-22222222222B";
  it("UUID 만 받아 format='plain' 전환 SQL 을 만든다 (markdown 인 것만, 한 트랜잭션, 중복 제거)", () => {
    const sql = plainFormatSql([A, B, A], ["과목: 전체"])!;
    expect(sql).toContain("-- 과목: 전체");
    expect(sql).toContain("대상 2문항");
    expect(sql).toContain("begin;");
    expect(sql).toContain(`update catalog.questions set format = 'plain'\nwhere format = 'markdown' and id in (\n  '${A}',\n  '${B.toLowerCase()}'\n);`);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
  });
  it("UUID 가 아닌 값이 있으면 null, 비면 안내만", () => {
    expect(plainFormatSql([A, "x'); drop table t; --"])).toBeNull();
    const empty = plainFormatSql([])!;
    expect(empty).toContain("바꿀 문항이 없습니다");
    expect(empty).not.toContain("update");
  });
});

describe("bodyPlaces · excerpt", () => {
  it("빈 자리는 빼고 질문 → 선지 n → 선지 n 해설 → 해설 순", () => {
    expect(bodyPlaces({ prompt: "p", choices: [{ text: "a", explanation: "ea" }, { text: "b", explanation: null }], explanation: null }).map((x) => x.place)).toEqual(["질문", "선지 1", "선지 1 해설", "선지 2"]);
    expect(excerpt("  가\n나  ", 80)).toBe("가 나");
    expect(excerpt("가나다", 2)).toBe("가나…");
  });
});

describe("looksLikeUnfencedCode (D-022 점검 code_unfenced)", () => {
  it("코드 줄 후보(; { } 끝 · 머리말 · 4칸 들여쓰기)가 2줄 이상 이어지면 true", () => {
    expect(looksLikeUnfencedCode("다음 코드의 출력은?\nint main() {\n  printf(\"hi\");\n}")).toBe(true);
    expect(looksLikeUnfencedCode("SELECT name\nFROM emp\nWHERE a = 1")).toBe(true);
    expect(looksLikeUnfencedCode("def f(x):\n    return x + 1")).toBe(true);
    expect(looksLikeUnfencedCode("for (i = 0; i < n; i++)\n    sum += i")).toBe(true);
    expect(looksLikeUnfencedCode("#include <stdio.h>\n#include <stdlib.h>")).toBe(true);
  });
  it("한 줄뿐이거나, 울타리 안이거나, 평범한 글이면 false", () => {
    expect(looksLikeUnfencedCode("x = 1;")).toBe(false);
    expect(looksLikeUnfencedCode("SELECT * FROM t 의 결과는?")).toBe(false);
    expect(looksLikeUnfencedCode("```c\nint main() {\n  return 0;\n}\n```")).toBe(false);
    expect(looksLikeUnfencedCode("다음 중 옳은 것은?\n학교 경영 계획은 무엇인가")).toBe(false);
    expect(looksLikeUnfencedCode("첫 줄;\n\n둘째 줄;")).toBe(false);
    expect(looksLikeUnfencedCode("")).toBe(false);
  });
});

describe("D-022 리뷰 반영 — whitespace 경고 · 힌트 · SQL 머리 주석", () => {
  const WS = W.whitespace;
  it("I-4c 글자 사이 연속 공백·빈 줄 2줄 이상은 whitespace 경고 (깨짐 아님)", () => {
    expect(lintMarkdown("가  나")).toContain(WS);
    expect(lintMarkdown("가\n\n\n나")).toContain(WS);
    expect(lintMarkdown("가\n \n\t\n나")).toContain(WS);
  });
  it("코드·수식·표·4칸 들여쓴 줄·목록 머리 뒤·줄 끝 공백은 보지 않는다", () => {
    for (const t of [
      "가 나\n\n다",
      "```\na  b\n\n\nc\n```",
      "인라인 `a  b` 코드",
      "$$a  b$$",
      "| a  | b |\n|---|---|\n| 1  | 2 |",
      "    a  b",
      "1.  가\n-   나",
      "줄 끝  \n다음 줄",
    ]) expect({ t, w: lintMarkdown(t).includes(WS) }).toEqual({ t, w: false });
  });
  it("S-2 힌트도 본문 자리 (해설 다음)", () => {
    expect(bodyPlaces({ prompt: "p", choices: [], explanation: "e", hint: "h" }).map((x) => x.place)).toEqual(["질문", "해설", "힌트"]);
    expect(lintQuestionMarkdown({ prompt: "p", choices: [], explanation: null, hint: "# 제목" })).toEqual([`힌트: ${W.heading}`]);
  });
  it("plainFormatSql 머리 줄의 줄바꿈은 공백으로 — SQL 이 주석 밖으로 나가지 않는다", () => {
    const sql = plainFormatSql(["11111111-1111-4111-8111-111111111111"], ["과목: A\nupdate catalog.questions set prompt = 'x';", "만든 때\r\n2026"])!;
    expect(sql).toContain("-- 과목: A update catalog.questions set prompt = 'x';");
    expect(sql).toContain("-- 만든 때 2026");
    expect(sql.split("\n").filter((l) => l.startsWith("update"))).toHaveLength(1); // 진짜 update 한 줄뿐
  });
});
