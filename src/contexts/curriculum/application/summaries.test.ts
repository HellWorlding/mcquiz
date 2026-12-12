import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import { fakeDeps, learner } from "./fakes.test-util";
import { getSummaryView } from "./summaries";

const summary = (subjectId: string, body: Record<string, unknown>): KeywordSummary => ({
  id: `y-${subjectId}`, subjectId, unitId: null, trackId: null, body, status: "published", updatedAt: "2026-12-13T00:00:00Z",
});

describe("키워드 요약 화면 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    const r = await getSummaryView(fakeDeps(null), { subjectId: "s1", units: [] });
    expect(r.ok).toBe(false);
  });
  it("그 과목의 요약만 모은다", async () => {
    const deps = fakeDeps(learner, { summaries: [summary("s1", { conclusion: "가짜 결론" }), summary("s2", { conclusion: "다른 과목" })] });
    const r = await getSummaryView(deps, { subjectId: "s1", units: [] });
    expect(r.ok && r.data.conclusion).toBe("가짜 결론");
  });
  it("저장소 오류는 예외가 아니라 Result 실패", async () => {
    const deps = fakeDeps(learner);
    deps.summaries.list = async () => {
      throw new Error("db down");
    };
    const r = await getSummaryView(deps, { subjectId: "s1", units: [] });
    expect(r.ok).toBe(false);
  });
});
