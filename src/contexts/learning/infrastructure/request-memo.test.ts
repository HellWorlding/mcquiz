import { describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { fakeDeps, makeQuestion } from "../application/fakes.test-util";
import { createLimiter } from "@/shared/async";
import type { LearningDeps } from "../application/ports";
import { withReadMemo } from "./request-memo";
import { examOnlyBlock, scopeTitle } from "../application/quiz";
import { hiddenUnitIdsFor } from "../application/hidden";
import { visibleSavedIds } from "../application/saved-box";

const user: CurrentUser = { id: "u1", email: "u1@example.com", displayName: null, isAdmin: false, aiLimit: null };

/** 포트 호출 수를 센다 */
function counting() {
  const f = fakeDeps(user, { hidden: [{ userId: "u1", kind: "unit", targetId: "unitA", createdAt: "2026-12-01T00:00:00Z" }] });
  const calls: Record<string, number> = {};
  const count = <T extends object>(name: string, port: T): T =>
    Object.fromEntries(
      Object.entries(port).map(([k, fn]) => [
        k,
        typeof fn === "function"
          ? (...a: unknown[]) => {
              calls[`${name}.${k}`] = (calls[`${name}.${k}`] ?? 0) + 1;
              return (fn as (...x: unknown[]) => unknown)(...a);
            }
          : fn,
      ]),
    ) as T;
  const deps = { ...f.deps, catalog: count("catalog", f.deps.catalog), stats: count("stats", f.deps.stats), hidden: count("hidden", f.deps.hidden) };
  return { deps, calls };
}

describe("withReadMemo (화면 로더의 요청당 읽기 기억)", () => {
  it("같은 과목·단원·통계·숨김을 여러 use case 가 불러도 포트는 한 번만 읽는다", async () => {
    const { deps, calls } = counting();
    const memo = withReadMemo(deps);
    await Promise.all([
      examOnlyBlock(memo, ["s1"]),
      examOnlyBlock(memo, ["s1"]),
      scopeTitle(memo, { kind: "units", subjectId: "s1", unitIds: ["unitA"] }, "퀴즈"),
      hiddenUnitIdsFor(memo, "s1"),
      visibleSavedIds(memo, "s1", ["q1"]),
      visibleSavedIds(memo, "s1", ["q2"]),
    ]);
    expect(calls["catalog.getSubject"]).toBe(1);
    expect(calls["catalog.listUnits"]).toBe(1);
    expect(calls["stats.questionStats"]).toBe(1);
    expect(calls["hidden.list"]).toBe(1);
  });
  it("인자가 다르면 따로 읽고, 쓰기 포트는 기억하지 않는다", async () => {
    const { deps, calls } = counting();
    const memo = withReadMemo(deps);
    await memo.catalog.listUnits("s1");
    await memo.catalog.listUnits("s2");
    expect(calls["catalog.listUnits"]).toBe(2);
    await memo.hidden.add("u1", "unit", "unitB", "2026-12-02T00:00:00Z");
    await memo.hidden.add("u1", "unit", "unitC", "2026-12-02T00:00:00Z");
    expect(calls["hidden.add"]).toBe(2);
  });
  it("결과는 기억하지 않은 포트와 같다", async () => {
    const { deps } = counting();
    const memo = withReadMemo(deps);
    expect(await hiddenUnitIdsFor(memo, "s1")).toEqual(await hiddenUnitIdsFor(deps, "s1"));
    expect(await scopeTitle(memo, { kind: "units", subjectId: "s1", unitIds: ["unitA"] }, "퀴즈")).toBe(await scopeTitle(deps, { kind: "units", subjectId: "s1", unitIds: ["unitA"] }, "퀴즈"));
  });
  it("숨김 쓰기(add·remove) 뒤 같은 deps 로 다시 읽으면 새 값이다", async () => {
    const { deps, calls } = counting();
    const memo = withReadMemo(deps);
    expect((await memo.hidden.list("u1")).map((h) => h.targetId)).toEqual(["unitA"]);
    await memo.hidden.add("u1", "unit", "unitB", "2026-12-02T00:00:00Z");
    expect((await memo.hidden.list("u1")).map((h) => h.targetId).sort()).toEqual(["unitA", "unitB"]);
    await memo.hidden.remove("u1", "unit", "unitA");
    expect((await memo.hidden.list("u1")).map((h) => h.targetId)).toEqual(["unitB"]);
    expect(calls["hidden.list"]).toBe(3);
  });
  it("문항 본문은 id 마다 기억해 겹치는 id 를 다시 읽지 않고, 요청한 순서로 돌려주며 읽을 수 없는 문항은 뺀다", async () => {
    const f = fakeDeps(user, { questions: ["q1", "q2", "q3"].map((id) => makeQuestion(id)) });
    const asked: string[][] = [];
    const deps: LearningDeps = { ...f.deps, catalog: { ...f.deps.catalog, questionsByIds: async (ids) => (asked.push(ids), f.deps.catalog.questionsByIds(ids)) } };
    const memo = withReadMemo(deps);
    expect((await memo.catalog.questionsByIds(["q2", "q1", "q2"])).map((q) => q.id)).toEqual(["q2", "q1"]);
    expect((await memo.catalog.questionsByIds(["q3", "nope", "q1"])).map((q) => q.id)).toEqual(["q3", "q1"]);
    expect(asked).toEqual([["q2", "q1"], ["q3", "nope"]]);
    expect(await memo.catalog.questionsByIds([])).toEqual([]);
  });
  it("문항 본문 읽기가 실패하면 기억하지 않아 다음 호출이 다시 읽는다", async () => {
    const f = fakeDeps(user, { questions: [makeQuestion("q1")] });
    let n = 0;
    const deps: LearningDeps = { ...f.deps, catalog: { ...f.deps.catalog, questionsByIds: async (ids) => (++n === 1 ? Promise.reject(new Error("일시 오류")) : f.deps.catalog.questionsByIds(ids)) } };
    const memo = withReadMemo(deps);
    await expect(memo.catalog.questionsByIds(["q1"])).rejects.toThrow("일시 오류");
    expect((await memo.catalog.questionsByIds(["q1"])).map((q) => q.id)).toEqual(["q1"]);
    expect(n).toBe(2);
  });
  it("미리 읽기와 문항 조각 읽기가 겹쳐도 같은 실행기를 지나 동시에 상한(4) 개만 돈다 (이어서 풀기 경로)", async () => {
    const many = Array.from({ length: 801 }, (_, i) => makeQuestion(`m${i}`));
    const f = fakeDeps(user, { questions: many });
    let running = 0;
    let peak = 0;
    const slow =
      <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
      async (...a: A) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 2));
        running--;
        return fn(...a);
      };
    const c = f.deps.catalog;
    const deps: LearningDeps = {
      ...f.deps,
      catalog: { ...c, listUnits: slow(c.listUnits), getSubject: slow(c.getSubject), questionsByIds: slow(c.questionsByIds) },
      stats: { ...f.deps.stats, questionStats: slow(f.deps.stats.questionStats) },
    };
    const memo = withReadMemo(deps, createLimiter(4));
    // loadQuiz 처럼: 미리 읽기 3개를 기다리지 않고 보낸 뒤 문항 801개(조각 5개)를 읽는다
    const pre = [memo.catalog.listUnits("S"), memo.catalog.getSubject("S"), memo.stats.questionStats("S")];
    const qs = await memo.catalog.questionsByIds(many.map((q) => q.id));
    await Promise.all(pre);
    expect(qs.map((q) => q.id)).toEqual(many.map((q) => q.id));
    expect(peak).toBe(4);
  });
  it("응시용 문항도 조각마다 실행기를 지나고 순서를 지킨다", async () => {
    const many = Array.from({ length: 401 }, (_, i) => makeQuestion(`e${i}`));
    const f = fakeDeps(user, { questions: many });
    const sizes: number[] = [];
    const deps: LearningDeps = { ...f.deps, catalog: { ...f.deps.catalog, examQuestionsByIds: async (ids) => (sizes.push(ids.length), f.deps.catalog.examQuestionsByIds(ids)) } };
    const memo = withReadMemo(deps);
    const want = [...many].reverse().map((q) => q.id);
    expect((await memo.catalog.examQuestionsByIds(want)).map((q) => q.id)).toEqual(want);
    expect(sizes).toEqual([200, 200, 1]);
  });
});
