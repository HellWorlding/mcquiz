import { Buffer } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { correctOrds, parseQuestionDoc, toQuestionDoc } from "@/contexts/catalog";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 복수 정답 4a/12: apply_import 가 정답 ord 목록(correct_choices)을 받아 선지 insert 에서 is_correct 를 넣는다.
 * 단일 correct_choice 봉투도 계속 받는다(MA21). 옛 열 correct_choice 는 MA9 값, 정답 0개면 needs_review(MA2).
 * 결과는 커밋 뒤(동기화 트리거가 돈 뒤)에 읽는다.
 */
describe("catalog.apply_import — 정답 목록", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let admin: Awaited<ReturnType<typeof userDb>>;

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    admin = await userDb("multi-import-admin@test.local", undefined, { admin: true });
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  const choices = (n: number) => Array.from({ length: n }, (_, i) => ({ ord: i + 1, text: `선지 ${i + 1}`, explanation: `해설 ${i + 1}` }));
  const apply = (payload: { inserts?: unknown[]; updates?: unknown[]; title?: string }) =>
    admin.db.schema("catalog").rpc("apply_import", {
      p_payload: Buffer.from(JSON.stringify({ subject_id: subject.id, set: { id: null, title: payload.title ?? "정답 목록" }, inserts: payload.inserts ?? [], updates: payload.updates ?? [] })).toString("base64"),
    });
  const read = async (prompt: string) => {
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("id, correct_choice, choice_count, needs_review, choices(ord, is_correct, explanation)").eq("subject_id", subject.id).eq("prompt", prompt).single();
    if (error) throw error;
    const cs = [...data.choices].sort((a, b) => a.ord - b.ord);
    return { ...data, correct: cs.filter((c) => c.is_correct).map((c) => c.ord), explanations: cs.map((c) => c.explanation) };
  };

  it("복수 정답·단일 목록·단일 번호·빈 목록을 넣고, 선지 6개 이상도 받는다", async () => {
    const res = await apply({
      inserts: [
        { prompt: "복수 6지", ord: 1, choices: choices(6), correct_choices: [5, 1, 3], answer_count: 3 },
        { prompt: "단일 목록", ord: 2, choices: choices(4), correct_choices: [2] },
        { prompt: "단일 번호", ord: 3, choices: choices(5), correct_choice: 4 },
        { prompt: "정답 없음", ord: 4, choices: choices(2), correct_choices: [] },
        { prompt: "10지 2정답", ord: 5, choices: choices(10), correct_choices: [10, 2] },
      ],
    });
    if (res.error) throw res.error;
    expect(res.data).toMatchObject({ inserted: 5, updated: 0 });
    expect(await read("복수 6지")).toMatchObject({ correct: [1, 3, 5], correct_choice: null, choice_count: 6, needs_review: false });
    expect(await read("단일 목록")).toMatchObject({ correct: [2], correct_choice: 2, needs_review: false });
    expect(await read("단일 번호")).toMatchObject({ correct: [4], correct_choice: 4, needs_review: false });
    expect(await read("정답 없음")).toMatchObject({ correct: [], correct_choice: null, choice_count: 2, needs_review: true });
    const ten = await read("10지 2정답");
    expect(ten).toMatchObject({ correct: [2, 10], correct_choice: null, choice_count: 10 });
    // 해설은 선지에 붙은 채로 저장된다
    expect(ten.explanations).toEqual(choices(10).map((c) => c.explanation));
  });

  it("덮어쓰기: 단일 → 복수, 복수 → 단일, 복수 → 없음 으로 선지 정답 표시와 옛 열이 바뀐다", async () => {
    const single = await read("단일 번호");
    const multi = await read("복수 6지");
    const ten = await read("10지 2정답");
    const res = await apply({
      updates: [
        { id: single.id, prompt: "단일 번호", choices: choices(7), correct_choices: [2, 7] },
        { id: multi.id, prompt: "복수 6지", choices: choices(6), correct_choice: 6 },
        { id: ten.id, prompt: "10지 2정답", choices: choices(3) },
      ],
    });
    if (res.error) throw res.error;
    expect(res.data).toMatchObject({ inserted: 0, updated: 3 });
    expect(await read("단일 번호")).toMatchObject({ correct: [2, 7], correct_choice: null, choice_count: 7, needs_review: false });
    expect(await read("복수 6지")).toMatchObject({ correct: [6], correct_choice: 6, needs_review: false });
    expect(await read("10지 2정답")).toMatchObject({ correct: [], correct_choice: null, choice_count: 3, needs_review: true });
  });

  it.each([
    ["두 필드 함께", { correct_choice: 1, correct_choices: [1, 2] }, "함께 쓸 수 없음"],
    ["범위 밖", { correct_choices: [1, 5] }, "선지 범위를 벗어남"],
    ["0번", { correct_choices: [0] }, "선지 범위를 벗어남"],
    ["겹친 번호", { correct_choices: [2, 2] }, "겹침"],
    ["전부 정답", { correct_choices: [1, 2, 3, 4] }, "모두 정답"],
    ["번호가 아닌 목록", { correct_choices: ["1"] }, "번호 배열"],
    ["목록이 아님", { correct_choices: 2 }, "번호 배열"],
    ["answer_count 불일치", { correct_choices: [1, 3], answer_count: 3 }, "answer_count"],
    ["선지 11개", { choices: choices(11), correct_choices: [1] }, "선지가 11개"],
    ["선지 1개", { choices: choices(1), correct_choices: [] }, "선지가 1개"],
  ])("%s 이면 거부하고 아무 행도 남기지 않는다", async (_name, patch, message) => {
    const prompt = `거부 ${_name}`;
    const res = await apply({ title: `거부 세트 ${_name}`, inserts: [{ prompt: "같이 들어갈 정상 문항", ord: 9, choices: choices(4), correct_choices: [1] }, { prompt, ord: 10, choices: choices(4), ...patch }] });
    expect(res.error?.message ?? "").toContain(message);
    const { data } = await serviceDb().schema("catalog").from("questions").select("id").eq("subject_id", subject.id).in("prompt", [prompt, "같이 들어갈 정상 문항"]);
    expect(data).toEqual([]);
  });

  it("앱 경로(importQuestions)의 단일 정답 반입도 선지 정답 표시로 저장된다 (봉투는 목록으로 간다)", async () => {
    const user: CurrentUser = { id: admin.id, email: "multi-import-admin@test.local", displayName: null, isAdmin: true, aiLimit: null };
    const api = makeCatalogApi(admin.db, user, { ai: null });
    const r = await api.importQuestions({ mode: "commit", questions: [{ subject: subject.name, unit_path: ["정답"], prompt: "앱 경로 문항", correct_choice: 3, choices: ["가", "나", "다", "라", "마"] }] });
    if (!r.ok) throw new Error(r.error);
    expect(await read("앱 경로 문항")).toMatchObject({ correct: [3], correct_choice: 3, choice_count: 5, needs_review: false });
  });

  it("MA20 문서 → 반입 → 문서 왕복: [x] 여러 개·선지 6개가 그대로, 정답수 대조가 다르면 그 문항만 거부", async () => {
    const user: CurrentUser = { id: admin.id, email: "multi-import-admin@test.local", displayName: null, isAdmin: true, aiLimit: null };
    const api = makeCatalogApi(admin.db, user, { ai: null });
    const doc = toQuestionDoc(null, [
      { no: 1, unitPath: ["문서 왕복"], prompt: "문서 복수 정답", choices: ["가", "나", "다", "라", "마", "바"].map((text) => ({ text, explanation: `${text} 해설` })), correct: [2, 6], explanation: "해설", difficulty: null, tags: [] },
      { no: 2, unitPath: ["문서 왕복"], prompt: "문서 단일 정답", choices: ["가", "나"].map((text) => ({ text, explanation: null })), correct: [1], explanation: null, difficulty: null, tags: [] },
    ]);
    const bad = `${doc}\n### 3.\n정답수가 다른 문항\n\n- [x] 가\n- [x] 나\n- [ ] 다\n\n> 메타: 정답수 1\n`;
    const check = await api.importQuestions({ mode: "check", markdown: bad, subjectId: subject.id });
    if (!check.ok) throw new Error(check.error);
    expect(check.data).toMatchObject({ received: 3, valid: 2, failed: 1, multi_answer: "복수 정답 1문항(2개 1)" });
    const commit = await api.importQuestions({ mode: "commit", markdown: doc, subjectId: subject.id });
    if (!commit.ok) throw new Error(commit.error);
    expect(await read("문서 복수 정답")).toMatchObject({ correct: [2, 6], correct_choice: null, choice_count: 6, needs_review: false });
    const ids = await Promise.all(["문서 복수 정답", "문서 단일 정답"].map(async (p) => (await read(p)).id));
    const qs = await api.questionsByIds(ids);
    expect(qs.map((q) => correctOrds(q.choices))).toEqual([[2, 6], [1]]);
    const back = toQuestionDoc(null, qs.map((q, i) => ({ no: i + 1, unitPath: ["문서 왕복"], prompt: q.prompt, choices: q.choices, correct: correctOrds(q.choices), explanation: q.explanation, difficulty: null, tags: [] })));
    expect(back).toBe(doc);
    expect(parseQuestionDoc(back).questions.map((q) => q.correct)).toEqual([[2, 6], [1]]);
  });
});
