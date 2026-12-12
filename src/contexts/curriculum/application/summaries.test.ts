import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import { fakeDeps, learner } from "./fakes.test-util";
import { getGuestSummaryView, getSummaryView } from "./summaries";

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
  it("저장소 오류 문구에 DB 메시지를 싣지 않는다", async () => {
    const deps = fakeDeps(learner);
    deps.summaries.list = async () => {
      throw new Error("policy summaries_x violated");
    };
    const r = await getSummaryView(deps, { subjectId: "s1", units: [] });
    expect(JSON.stringify(r)).not.toContain("policy");
  });
});

describe("게스트 요약 화면 use case", () => {
  it("로그인 없이 게시된 요약을 모은다", async () => {
    const draft = { ...summary("s1", { conclusion: "초안" }), id: "d", status: "draft" as const };
    const deps = fakeDeps(null, { summaries: [summary("s1", { conclusion: "공개 결론" }), draft] });
    const r = await getGuestSummaryView(deps, { subjectId: "s1", units: [] });
    expect(r.ok && r.data.conclusion).toBe("공개 결론");
  });
  it("저장소 오류는 Result 실패", async () => {
    const deps = fakeDeps(null);
    deps.summaries.listGuest = async () => {
      throw new Error("x");
    };
    expect((await getGuestSummaryView(deps, { subjectId: "s1", units: [] })).ok).toBe(false);
  });
});
