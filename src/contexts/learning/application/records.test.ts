import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { hasRecords } from "./records";

describe("hasRecords", () => {
  it("게스트는 전부 false, 빈 배열은 {}", async () => {
    const { deps } = fakeDeps(null);
    expect(await hasRecords(deps, ["q1", "q2"])).toEqual({ ok: true, data: { q1: false, q2: false } });
    expect(await hasRecords(fakeDeps(user).deps, [])).toEqual({ ok: true, data: {} });
  });
  it("풀이·표시·메모·모의고사 답안이 있는 문항만 true, 남의 기록은 무시, 중복 id 정리", async () => {
    const { deps, st } = fakeDeps(user);
    const other = "someone-else";
    st.attempts.push({ id: "a1", questionId: "q1", selectedOrds: [1], isCorrect: true, confused: false, elapsedSec: null, createdAt: st.now, userId: user.id } as never);
    st.marks.push({ userId: user.id, questionId: "q2", kind: "saved", at: st.now });
    st.notes.push({ userId: user.id, questionId: "q3", content: "m", updatedAt: st.now });
    st.marks.push({ userId: other, questionId: "q5", kind: "saved", at: st.now });
    st.exams.push({ id: "s1", userId: user.id } as never);
    st.examAnswers.push({ sittingId: "s1", questionId: "q6", selectedOrds: [1], confused: false, answeredAt: st.now, isCorrect: null });
    const r = await hasRecords(deps, ["q1", "q2", "q3", "q4", "q5", "q6", "q1"]);
    expect(r).toEqual({ ok: true, data: { q1: true, q2: true, q3: true, q4: false, q5: false, q6: true } });
  });
  it("읽기 실패는 err", async () => {
    const { deps } = fakeDeps(user);
    deps.stats.recordedQuestionIds = async () => {
      throw new Error("boom");
    };
    expect(await hasRecords(deps, ["q1"])).toEqual({ ok: false, error: "boom" });
  });
});
