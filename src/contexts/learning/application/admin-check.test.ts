import { describe, expect, it, vi } from "vitest";
import { fakeDeps, makeQuestion, user } from "./fakes.test-util";
import { examOnlyBlock, resolveQuizIds } from "./quiz";
import type { LearningDeps } from "./ports";

/**
 * 퀴즈 조립은 토큰 사용자(deps.user)로 시작하고, 관리자 여부(프로필)는 모의고사 전용 과목 검사에서만 deps.isAdmin() 으로 기다린다 (2026-12-26 결정).
 */
const exam = (id: string) => makeQuestion(id, { subject_id: "E", set_id: "eset" });
const init = {
  questions: [makeQuestion("q1"), makeQuestion("q2"), exam("e1")],
  sets: [{ id: "eset", title: "1회", subjectId: "E" }],
  examOnlySubjects: ["E"],
};
const base = { filter: "all", order: { kind: "seq", offset: 0 }, count: "all" } as const;

function lazy(isAdmin: boolean) {
  const { deps } = fakeDeps(user, init);
  const check = vi.fn(async () => isAdmin);
  const d: LearningDeps = { ...deps, user: { id: user.id, email: user.email }, isAdmin: check };
  return { deps: d, check };
}

describe("모의고사 전용 검사의 관리자 판단", () => {
  it("관리자(프로필)는 전용 과목 세트도 미리 본다", async () => {
    const { deps, check } = lazy(true);
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "set", setId: "eset" } });
    expect(r.ok && r.data.ids).toEqual(["e1"]);
    expect(check).toHaveBeenCalled();
    expect(await examOnlyBlock(deps, ["E"])).toBeNull();
  });
  it("관리자가 아니면 거부한다", async () => {
    const { deps } = lazy(false);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "set", setId: "eset" } })).toEqual({ ok: false, error: "이 과목은 모의고사로만 풉니다." });
  });
  it("빈 ids 범위는 관리자 여부를 묻지 않는다", async () => {
    const { deps, check } = lazy(false);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "ids", ids: [] } })).toEqual({ ok: true, data: { ids: [], total: 0 } });
    expect(check).not.toHaveBeenCalled();
  });
});
