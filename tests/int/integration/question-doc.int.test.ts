import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { tools, type ToolContext } from "@/contexts/integration";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 문항 마크다운 문서 왕복 (D-023): MCP import_questions(markdown) → list_questions(markdown) → 다시 import_questions(markdown).
 * 로컬 Supabase 에서 apply_import 봉투·덮어쓰기(C7)·RLS 를 그대로 거친다.
 */
const F = "```";
const DOC = (unit: string) => `# 무시되는 과목 이름

## ${unit} > 소단원

### 1.

다음 표에서 dept 가 A 인 행 수는?

| eno | dept |
|---|---|
| 1 | A |
| 2 | B |
| 3 | A |

- [ ] 1
- [x] 2
- [ ] 3
- [ ] 0

eno 1, 3 두 행이다.

4) 행이 있으므로 0 은 아니다.

> 메타: 난이도 1 · 태그 선택 연산

### 2.

다음 코드의 출력은?

${F}python
# - [ ] 울타리 안의 가짜 선지
### 가짜 제목
print(1 + 1)
${F}

- [x] 2
- [ ] 11
- [ ]
  ${F}
  오류
  ${F}
- [ ] 없음

2) 문자열이 아니라 정수 덧셈이다.

### 3.

$$
\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}
$$

의 행렬식은?

- [ ] 2
- [x] -2
- [ ] 10
- [ ] -10

$$ad - bc = 4 - 6 = -2$$

> 메타: 검토필요 · 난이도 상

### 4.

나중에 단원을 뗄 문항

- [ ] 가
- [ ] 나
- [x] 다
- [ ] 라
`;

describe("D-023 문항 마크다운 문서 왕복 (MCP)", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let c: ToolContext;
  const unit = `문서 왕복 ${Date.now()}`;

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    const a = await userDb("doc-admin@test.local", undefined, { admin: true });
    const user: CurrentUser = { id: a.id, email: "doc-admin@test.local", displayName: null, isAdmin: true, aiLimit: null };
    const catalog = makeCatalogApi(a.db, user, { ai: null });
    c = { user, access: {} as ToolContext["access"], catalog, learning: makeLearningApi(a.db, user, { catalog }), knowledge: {} as ToolContext["knowledge"], curriculum: {} as ToolContext["curriculum"], appHost: "example.test" };
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  const run = async (args: Record<string, unknown>) => {
    const r = await tools.import_questions.run(c, tools.import_questions.inputSchema.parse(args));
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const rows = async () => {
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("ord, unit_id, prompt, explanation, correct_choice, difficulty, tags, needs_review, format, choices(ord, text, explanation)").eq("subject_id", subject.id).order("ord");
    if (error) throw error;
    return data!.map((q) => ({ ...q, choices: [...q.choices].sort((x, y) => x.ord - y.ord) }));
  };

  const unitRows = async () => {
    const { data, error } = await serviceDb().schema("catalog").from("units").select("id, title, no, parent_id").eq("subject_id", subject.id).order("no");
    if (error) throw error;
    return data!;
  };

  it("반입(check → commit) → list_questions 마크다운 → 다시 반입: 새 문항 0 · 덮어쓰기 4(단원 없는 문항 포함) · problems 0, 본문 그대로", async () => {
    const check = await run({ markdown: DOC(unit), subject_id: subject.id, mode: "check" });
    expect(check).toMatchObject({ received: 4, valid: 4, failed: 0 });
    expect(check.problems).toHaveLength(4); // 단원이 새로 만들어진다는 안내만
    for (const p of check.problems) expect(p).toContain("새로 만들어집니다");
    const commit = await run({ markdown: DOC(unit), subject_id: subject.id, mode: "commit", set_title: "문서 반입" });
    expect(commit.results).toEqual([{ subject: subject.name, inserted: 4, updated: 0 }]);
    // 4번 문항은 단원 없는 문항으로 만든다 → 내보내기는 `##`, 다시 반입하면 같은 질문문의 기존 문항을 덮어쓰고 단원 없음 유지
    const { error: ue } = await serviceDb().schema("catalog").from("questions").update({ unit_id: null }).eq("subject_id", subject.id).eq("ord", 4);
    if (ue) throw ue;
    // T-041 단원에 번호를 매긴다 → 화면·풀이 기록 라벨은 "1강 - 문서 왕복 …" · "2강 - 소단원" 이지만 저장 제목은 그대로
    for (const [title, no] of [[unit, 1], ["소단원", 2]] as const) {
      const { error } = await serviceDb().schema("catalog").from("units").update({ no }).eq("subject_id", subject.id).eq("title", title);
      if (error) throw error;
    }
    const unitsBefore = await unitRows();
    expect(unitsBefore.map((u) => [u.title, u.no])).toEqual([[unit, 1], ["소단원", 2]]);
    const before = await rows();
    expect(before.map((q) => [q.ord, q.correct_choice, q.difficulty, q.needs_review, q.format, q.unit_id === null])).toEqual([
      [1, 2, "easy", false, "markdown", false],
      [2, 1, null, false, "markdown", false],
      [3, 2, "hard", true, "markdown", false],
      [4, 3, null, false, "markdown", true],
    ]);
    expect(before[0].prompt).toContain("|---|---|");
    expect(before[0].tags).toEqual(["선택 연산"]);
    expect(before[0].choices[3].explanation).toBe("행이 있으므로 0 은 아니다.");
    expect(before[1].prompt).toContain("### 가짜 제목");
    expect(before[1].choices[2].text).toBe(`${F}\n오류\n${F}`);
    expect(before[2].prompt).toContain("\\begin{pmatrix}");

    const listed = await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: subject.id, format: "markdown" }));
    expect(listed.isError).toBeFalsy();
    const md = listed.content[0].text;
    expect(md).toContain("## 풀이 기록");
    expect(md).toMatch(/^##\n\n### 4\.\n/m);
    // 문서의 단원 줄은 저장 제목 그대로, 번호 라벨은 풀이 기록 절에만
    expect(md).toContain(`\n## ${unit} > 소단원\n`);
    expect(md).toContain(`1강 - ${unit} › 2강 - 소단원 · 1번`);

    const again = await run({ markdown: md, subject_id: subject.id, mode: "check" });
    expect(again).toMatchObject({ received: 4, valid: 4, failed: 0, duplicates_with_existing: 4, problems: [] });
    const recommit = await run({ markdown: md, subject_id: subject.id, mode: "commit" });
    expect(recommit.results).toEqual([{ subject: subject.name, inserted: 0, updated: 4 }]);
    expect(await rows()).toEqual(before);
    // 새 단원 0
    expect(await unitRows()).toEqual(unitsBefore);

    // 라벨이 붙은 경로(옛 내보내기·list_units 의 path)로 보내도 접두를 뗀 제목으로 기존 단원을 찾는다
    const labeled = DOC(`1강 - ${unit}`).replace("> 소단원", "> 2강 - 소단원");
    const lc = await run({ markdown: labeled, subject_id: subject.id, mode: "check" });
    expect(lc).toMatchObject({ received: 4, valid: 4, failed: 0 });
    expect(lc.problems.filter((p: string) => p.includes("새로 만들어집니다"))).toEqual([]);
    // 4번은 단원을 뗀 기존 문항과 단원이 달라 새로 들어간다 (1~3번은 같은 단원을 찾아 덮어쓰기)
    const lcommit = await run({ markdown: labeled, subject_id: subject.id, mode: "commit" });
    expect(lcommit.results).toEqual([{ subject: subject.name, inserted: 1, updated: 3 }]);
    expect(await unitRows()).toEqual(unitsBefore);
  });

  it("복수 정답 왕복 (MA20·§5.4): 문서 반입 → list_questions JSON 의 correct_choices · 마크다운 → 다시 반입해도 선지 정답 집합 그대로", async () => {
    const mu = `복수 왕복 ${Date.now()}`;
    const doc = `## ${mu}

### 1.

다음 중 연결 지향 프로토콜의 특징을 모두 고르시오.

- [x] 3방향 핸드셰이크로 연결을 연다
- [ ] 순서 보장이 없다
- [x] 손실된 세그먼트를 다시 보낸다
- [ ] 헤더가 8바이트로 고정이다
- [x] 흐름 제어를 한다

### 2.

단일 정답 문항

- [ ] 가
- [x] 나
- [ ] 다
- [ ] 라
`;
    const commit = await run({ markdown: doc, subject_id: subject.id, mode: "commit", set_title: "복수 왕복" });
    expect(commit.results).toEqual([{ subject: subject.name, inserted: 2, updated: 0 }]);
    const marks = async () => {
      const { data, error } = await serviceDb().schema("catalog").from("questions").select("prompt, correct_choice, choices(ord, is_correct)").eq("subject_id", subject.id).in("prompt", ["다음 중 연결 지향 프로토콜의 특징을 모두 고르시오.", "단일 정답 문항"]).order("prompt");
      if (error) throw error;
      return data!.map((q) => [q.prompt, q.correct_choice, q.choices.filter((ch) => ch.is_correct).map((ch) => ch.ord).sort()]);
    };
    const before = await marks();
    expect(before).toEqual([["다음 중 연결 지향 프로토콜의 특징을 모두 고르시오.", null, [1, 3, 5]], ["단일 정답 문항", 2, [2]]]);

    const { data: mu1 } = await serviceDb().schema("catalog").from("units").select("id").eq("subject_id", subject.id).eq("title", mu).single();
    const listed = JSON.parse((await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: subject.id, unit_id: mu1!.id }))).content[0].text);
    expect(listed.questions.map((q: Record<string, unknown>) => [q.no, q.correct_choice, q.correct_choices])).toEqual([[1, null, [1, 3, 5]], [2, 2, undefined]]);
    const md = (await tools.list_questions.run(c, tools.list_questions.inputSchema.parse({ subject_id: subject.id, unit_id: mu1!.id, format: "markdown" }))).content[0].text;
    expect(md).toContain("- [x] 3방향 핸드셰이크로 연결을 연다\n- [ ] 순서 보장이 없다\n- [x] 손실된 세그먼트를 다시 보낸다\n- [ ] 헤더가 8바이트로 고정이다\n- [x] 흐름 제어를 한다");
    const again = await run({ markdown: md, subject_id: subject.id, mode: "check" });
    expect(again).toMatchObject({ received: 2, valid: 2, failed: 0, duplicates_with_existing: 2 });
    expect(again.multi_answer).toBe("복수 정답 1문항(3개 1)");
    const recommit = await run({ markdown: md, subject_id: subject.id, mode: "commit" });
    expect(recommit.results).toEqual([{ subject: subject.name, inserted: 0, updated: 2 }]);
    expect(await marks()).toEqual(before);
  });
});
