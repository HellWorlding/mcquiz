import { describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { fakeDeps } from "../application/fakes.test-util";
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
});
