import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * C10 (D-023 후속): apply_import 덮어쓰기는 보낸 선택 열만 바꾼다. JSON 에 키가 없으면 유지, 키가 null 이면 지운다.
 * 문항 마크다운 문서는 메타에 없는 열을 유지한다.
 */
describe("catalog.apply_import 덮어쓰기 — 보낸 열만", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let api: ReturnType<typeof makeCatalogApi>;

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    const a = await userDb("keep-admin@test.local", undefined, { admin: true });
    api = makeCatalogApi(a.db, { id: a.id, email: "keep-admin@test.local", displayName: null, isAdmin: true, aiLimit: null } satisfies CurrentUser, { ai: null });
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  const base = () => ({ subject: subject.name, unit_path: ["보존"], prompt: "보존 질문", correct_choice: 1, choices: ["가", "나", "다", "라"] });
  const row = async () => {
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("hint, topic, tags, trap_types, source_quote, source_page, points, difficulty, explanation").eq("subject_id", subject.id).single();
    if (error) throw error;
    return data!;
  };
  const commit = async (questions: Record<string, unknown>[]) => {
    const r = await api.importQuestions({ mode: "commit", questions });
    if (!r.ok) throw new Error(r.error);
    return r.data.results?.[0];
  };

  it("hint 없이 덮어쓰면 hint 유지, hint: null 이면 지움 (다른 선택 열도 같다)", async () => {
    await commit([{ ...base(), hint: "힌트", topic: "주제", tags: ["t"], trap_types: ["reversal"], source_quote: "근거", source_page: 7, points: 2, difficulty: "hard", explanation: "해설" }]);
    expect(await commit([{ ...base() }])).toMatchObject({ inserted: 0, updated: 1 });
    expect(await row()).toEqual({ hint: "힌트", topic: "주제", tags: ["t"], trap_types: ["reversal"], source_quote: "근거", source_page: 7, points: 2, difficulty: "hard", explanation: null });
    await commit([{ ...base(), hint: null, tags: [], source_page: null }]);
    expect(await row()).toMatchObject({ hint: null, tags: [], source_page: null, topic: "주제", trap_types: ["reversal"], source_quote: "근거", difficulty: "hard" });
  });

  it("문항 마크다운 문서로 덮어쓰면 메타에 있는 열만 바뀐다", async () => {
    const doc = "## 보존\n### 1.\n보존 질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n> 메타: 주제 새 주제 · 함정 partial_truth\n> 힌트: 둘째 힌트\n";
    const r = await api.importQuestions({ mode: "commit", markdown: doc, subjectId: subject.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.results?.[0]).toMatchObject({ inserted: 0, updated: 1 });
    expect(await row()).toMatchObject({ topic: "새 주제", trap_types: ["partial_truth"], hint: "둘째 힌트", source_quote: "근거", points: 2, difficulty: "hard" });
  });

  it("I3 plain 문항을 메타에 format 이 없는 문서로 덮어써도 plain 유지, 새 문항은 markdown", async () => {
    await commit([{ ...base(), prompt: "형식 질문", format: "plain" }]);
    const doc = "## 보존\n### 1.\n형식 질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n\n### 2.\n형식 새 질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n";
    const r = await api.importQuestions({ mode: "commit", markdown: doc, subjectId: subject.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.results?.[0]).toMatchObject({ inserted: 1, updated: 1 });
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("prompt, format").eq("subject_id", subject.id).like("prompt", "형식%").order("prompt");
    if (error) throw error;
    expect(data).toEqual([
      { prompt: "형식 새 질문", format: "markdown" },
      { prompt: "형식 질문", format: "plain" },
    ]);
  });
});
