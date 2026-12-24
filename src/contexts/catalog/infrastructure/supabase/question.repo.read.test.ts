import { describe, expect, it } from "vitest";
import type { Db } from "@/shared/db/types";
import { questionRepo } from "./question.repo";

/** 선지 행: correct 에 든 ord 만 정답 */
const choiceRows = (n: number, correct: number[]) =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, question_id: "q", ord: n - i, text: `선지${n - i}`, explanation: null, is_correct: correct.includes(n - i) }));

/** 문항 행. correct_choice 열은 옛 값 — 읽기는 이 열이 아니라 선지의 is_correct 로 정답을 정한다 */
const questionRow = (id: string, choices: ReturnType<typeof choiceRows>, correct_choice: number | null) => ({
  id, subject_id: "s", unit_id: null, set_id: null, kind: "normal", lesson_id: null, ord: 1, prompt: `질문 ${id}`, correct_choice, explanation: null, hint: null,
  topic: null, difficulty: null, trap_types: [], tags: [], points: null, needs_review: false, unit_confidence: null, source_quote: null, source_page: null, format: "markdown",
  choices,
});

/** 호출을 기록하는 가짜 PostgREST: from() 마다 한 번의 왕복으로 센다 */
function fakeDb(rows: unknown[]) {
  const calls: { table: string; select: string }[] = [];
  const chain = (call: { table: string; select: string }) => {
    const q: Record<string, unknown> = {};
    for (const m of ["in", "eq", "gt", "order", "limit", "range"]) q[m] = () => q;
    q.select = (s: string) => ((call.select = s), q);
    q.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
    return q;
  };
  const db = { schema: () => ({ from: (table: string) => { const call = { table, select: "" }; calls.push(call); return chain(call); } }) } as unknown as Db;
  return { db, calls };
}

describe("문항 읽기 — 선지 정답 표시(is_correct)를 끼워 읽는다", () => {
  it("byIds: 문항 N개도 조회 한 번, 선지 정답 표시가 실리고 correctChoice 는 계산값 (MA9·MA18)", async () => {
    const rows = [questionRow("q1", choiceRows(4, [2]), 2), questionRow("q2", choiceRows(5, [1, 4]), null), questionRow("q3", choiceRows(4, []), null)];
    const { db, calls } = fakeDb(rows);
    const [single, multi, none] = await questionRepo(db).byIds(["q1", "q2", "q3"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].select).toContain("choices(*)");
    expect(single.choices.map((c) => [c.ord, c.isCorrect])).toEqual([[1, false], [2, true], [3, false], [4, false]]);
    expect(single.correctChoice).toBe(2);
    expect(multi.choices.filter((c) => c.isCorrect).map((c) => c.ord)).toEqual([1, 4]);
    expect(multi.correctChoice).toBeNull();
    expect(none.correctChoice).toBeNull();
  });
  it("correctChoice 는 옛 열이 아니라 선지 표시에서 계산한다", async () => {
    const { db } = fakeDb([questionRow("q1", choiceRows(4, [3]), 1)]);
    expect((await questionRepo(db).byIds(["q1"]))[0].correctChoice).toBe(3);
  });
  it("printRowsByIds: 조회 한 번, 열 목록에 is_correct 가 있고 correct_choice 열은 읽지 않는다", async () => {
    const { db, calls } = fakeDb([questionRow("q1", choiceRows(4, [1, 2]), null), questionRow("q2", choiceRows(4, [4]), 4)]);
    const [a, b] = await questionRepo(db).printRowsByIds(["q1", "q2"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].select).toContain("choices(ord, text, explanation, is_correct)");
    expect(calls[0].select).not.toContain("correct_choice");
    expect(a.choices.filter((c) => c.isCorrect).map((c) => c.ord)).toEqual([1, 2]);
    expect(a.correctChoice).toBeNull();
    expect(b.correctChoice).toBe(4);
  });
  it("listBodies: 선지 끼워 읽기에 is_correct 를 싣는다", async () => {
    const { db, calls } = fakeDb([questionRow("q1", choiceRows(4, [2]), 2)]);
    const [r] = await questionRepo(db).listBodies("s");
    expect(calls).toHaveLength(1);
    expect(calls[0].select).toContain("choices(ord, text, explanation, is_correct)");
    expect(r.choices.find((c) => c.ord === 2)?.isCorrect).toBe(true);
  });
  it("sampleOf: 선지 정답 표시와 계산값을 싣는다", async () => {
    const { db } = fakeDb([questionRow("q1", choiceRows(5, [2, 5]), null)]);
    const q = await questionRepo(db).sampleOf("s");
    expect(q?.choices.filter((c) => c.isCorrect).map((c) => c.ord)).toEqual([2, 5]);
    expect(q?.correctChoice).toBeNull();
  });
});
