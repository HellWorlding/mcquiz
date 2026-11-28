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
    c = { user, access: {} as ToolContext["access"], catalog, learning: makeLearningApi(a.db, user, { catalog }), knowledge: {} as ToolContext["knowledge"], appHost: "example.test" };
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
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("ord, prompt, explanation, correct_choice, difficulty, tags, needs_review, format, choices(ord, text, explanation)").eq("subject_id", subject.id).order("ord");
    if (error) throw error;
    return data!.map((q) => ({ ...q, choices: [...q.choices].sort((x, y) => x.ord - y.ord) }));
  };

  it("반입(check → commit) → list_questions 마크다운 → 다시 반입: 새 문항 0 · 덮어쓰기 3 · problems 0, 본문 그대로", async () => {
    const check = await run({ markdown: DOC(unit), subject_id: subject.id, mode: "check" });
    expect(check).toMatchObject({ received: 3, valid: 3, failed: 0 });
    expect(check.problems).toHaveLength(3); // 단원이 새로 만들어진다는 안내만
    for (const p of check.problems) expect(p).toContain("새로 만들어집니다");
    const commit = await run({ markdown: DOC(unit), subject_id: subject.id, mode: "commit", set_title: "문서 반입" });
    expect(commit.results).toEqual([{ subject: subject.name, inserted: 3, updated: 0 }]);
    const before = await rows();
    expect(before.map((q) => [q.ord, q.correct_choice, q.difficulty, q.needs_review, q.format])).toEqual([
      [1, 2, "easy", false, "markdown"],
      [2, 1, null, false, "markdown"],
      [3, 2, "hard", true, "markdown"],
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

    const again = await run({ markdown: md, subject_id: subject.id, mode: "check" });
    expect(again).toMatchObject({ received: 3, valid: 3, failed: 0, duplicates_with_existing: 3, problems: [] });
    const recommit = await run({ markdown: md, subject_id: subject.id, mode: "commit" });
    expect(recommit.results).toEqual([{ subject: subject.name, inserted: 0, updated: 3 }]);
    expect(await rows()).toEqual(before);
  });
});
