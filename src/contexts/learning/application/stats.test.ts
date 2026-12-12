import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { rankSolvedSubjects, rankSubjects } from "./stats";

const subs = [{ id: "a", createdAt: "2026-01-01" }, { id: "b", createdAt: "2026-01-02" }];

describe("rankSubjects", () => {
  it("게스트는 활동이 없어 만든 순으로 ok", async () => {
    const r = await rankSubjects(fakeDeps(null).deps, subs);
    expect(r).toEqual({ ok: true, data: subs });
  });
  it("활동 조회가 실패하면 예외 대신 err", async () => {
    const { deps } = fakeDeps(user);
    deps.stats.subjectActivity = async () => {
      throw new Error("rpc 실패");
    };
    const r = await rankSubjects(deps, subs);
    expect(r).toEqual({ ok: false, error: "rpc 실패" });
  });
});

describe("rankSolvedSubjects", () => {
  const three = [...subs, { id: "c", createdAt: "2026-01-03" }];
  it("안 푼 과목은 빼고 최근 활동순으로 ok", async () => {
    const { deps } = fakeDeps(user);
    deps.stats.subjectActivity = async () => [
      { subjectId: "a", weakCount: 0, attemptCount: 2, lastAt: "2026-11-01T00:00:00Z" },
      { subjectId: "c", weakCount: 1, attemptCount: 5, lastAt: "2026-12-01T00:00:00Z" },
    ];
    const r = await rankSolvedSubjects(deps, three);
    expect(r).toEqual({ ok: true, data: [three[2], three[0]] });
  });
  it("게스트는 활동이 없어 빈 목록", async () => {
    const r = await rankSolvedSubjects(fakeDeps(null).deps, three);
    expect(r).toEqual({ ok: true, data: [] });
  });
  it("활동 조회가 실패하면 예외 대신 err", async () => {
    const { deps } = fakeDeps(user);
    deps.stats.subjectActivity = async () => {
      throw new Error("rpc 실패");
    };
    const r = await rankSolvedSubjects(deps, three);
    expect(r).toEqual({ ok: false, error: "rpc 실패" });
  });
});
