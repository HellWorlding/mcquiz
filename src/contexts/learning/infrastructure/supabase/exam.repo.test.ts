import { describe, expect, it } from "vitest";
import type { Db } from "@/shared/db/types";
import { examRepo } from "./exam.repo";

/** exam_answers 조회만 흉내 내는 가짜: range 로 잘라 주고, 호출된 정렬·범위를 기록한다 */
function fakeDb(total: number) {
  const calls: { order?: string; orderOpts?: unknown; ranges: [number, number][] } = { ranges: [] };
  const rows = Array.from({ length: total }, (_, i) => ({ question_id: `q${String(i).padStart(5, "0")}`, exam_answer_choices: [{ ord: 3 }, { ord: 1 }], confused: false, answered_at: "t", is_correct: true }));
  const q = {
    select: () => q,
    eq: () => q,
    order: (col: string, opts?: unknown) => {
      calls.order = col;
      calls.orderOpts = opts;
      return q;
    },
    range: async (from: number, to: number) => {
      calls.ranges.push([from, to]);
      return { data: rows.slice(from, Math.min(to, 999 + from) + 1), error: null };
    },
  };
  const db = { schema: () => ({ from: () => q }) } as unknown as Db;
  return { db, calls };
}

describe("examRepo.answers — 1000행 넘는 시험도 전부", () => {
  it("1001문항 답안을 두 페이지로 모두 가져오고 question_id 로 정렬한다", async () => {
    const { db, calls } = fakeDb(1001);
    const a = await examRepo(db).answers("S");
    expect(a).toHaveLength(1001);
    expect(a[0].selectedOrds).toEqual([1, 3]); // 끼워 읽은 답안 선지를 오름차순으로
    expect(calls.order).toBe("question_id");
    expect(calls.orderOpts).toEqual({ ascending: true });
    expect(calls.ranges).toEqual([[0, 999], [1000, 1999]]);
  });
  it("1000행 이하는 한 번만", async () => {
    const { db, calls } = fakeDb(3);
    expect(await examRepo(db).answers("S")).toHaveLength(3);
    expect(calls.ranges).toHaveLength(1);
  });
});
