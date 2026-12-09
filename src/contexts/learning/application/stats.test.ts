import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { rankSubjects } from "./stats";

const subs = [{ id: "a", createdAt: "2026-01-01" }, { id: "b", createdAt: "2026-01-02" }];

describe("rankSubjects", () => {
  it("게스트는 활동이 없어 만든 순으로 ok", async () => {
    const r = await rankSubjects(fakeDeps(null).deps, subs);
    expect(r).toEqual({ ok: true, data: subs });
  });
  it("활동 조회가 실패하면 예외 대신 err", async () => {
    const { deps } = fakeDeps(user());
    deps.stats.subjectActivity = async () => {
      throw new Error("rpc 실패");
    };
    const r = await rankSubjects(deps, subs);
    expect(r).toEqual({ ok: false, error: "rpc 실패" });
  });
});
