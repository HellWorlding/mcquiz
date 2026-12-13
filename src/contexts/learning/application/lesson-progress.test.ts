import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { finishCheckRound, listLessonProgress, recordLessonPage } from "./lesson-progress";

describe("recordLessonPage", () => {
  it("게스트는 기록하지 않고 ok(null)", async () => {
    const { deps, st } = fakeDeps(null);
    expect(await recordLessonPage(deps, { lessonId: "l1", page: 1, pageCount: 3 })).toEqual({ ok: true, data: null });
    expect(st.lessonProgress).toEqual([]);
  });
  it("범위 밖 쪽은 저장소를 부르기 전에 거부", async () => {
    const { deps, st } = fakeDeps(user);
    for (const [page, pageCount] of [[0, 3], [4, 3], [1, 0], [1, 501], [1.5, 3]]) {
      expect(await recordLessonPage(deps, { lessonId: "l1", page, pageCount })).toEqual({ ok: false, error: "invalid_page" });
    }
    expect(st.lessonProgress).toEqual([]);
  });
  it("기록하고 돌아온 진도를 준다. 앞쪽으로 돌아가도 maxPage 는 유지", async () => {
    const { deps } = fakeDeps(user);
    await recordLessonPage(deps, { lessonId: "l1", page: 3, pageCount: 3 });
    const r = await recordLessonPage(deps, { lessonId: "l1", page: 1, pageCount: 3 });
    expect(r.ok && r.data).toMatchObject({ lastPage: 1, maxPage: 3, pageCount: 3 });
  });
  it("저장소 실패는 err", async () => {
    const { deps } = fakeDeps(user);
    deps.lessonProgress.recordPage = async () => {
      throw new Error("lesson_not_found");
    };
    expect(await recordLessonPage(deps, { lessonId: "x", page: 1, pageCount: 1 })).toEqual({ ok: false, error: "lesson_not_found" });
  });
});

describe("finishCheckRound", () => {
  it("게스트는 로그인 필요", async () => {
    expect(await finishCheckRound(fakeDeps(null).deps, { lessonId: "l1" })).toEqual({ ok: false, error: "login_required" });
  });
  it("진도를 돌려주고, 저장소 오류는 err 로", async () => {
    const { deps, st } = fakeDeps(user);
    expect(await finishCheckRound(deps, { lessonId: "l1" })).toEqual({ ok: false, error: "lesson_not_found" });
    st.lessonProgress.push({ lessonId: "l1", subjectId: "S", lastPage: 1, maxPage: 1, pageCount: 1, checkRounds: 0, completedAt: null, completedReason: null });
    const r = await finishCheckRound(deps, { lessonId: "l1" });
    expect(r.ok && r.data.checkRounds).toBe(1);
  });
});

describe("listLessonProgress", () => {
  it("게스트는 빈 배열, 로그인은 과목의 진도만", async () => {
    expect(await listLessonProgress(fakeDeps(null).deps, "S")).toEqual([]);
    const { deps, st } = fakeDeps(user);
    const base = { lastPage: 1, maxPage: 1, pageCount: 1, checkRounds: 0, completedAt: null, completedReason: null };
    st.lessonProgress.push({ lessonId: "a", subjectId: "S", ...base }, { lessonId: "b", subjectId: "T", ...base });
    expect((await listLessonProgress(deps, "S")).map((p) => p.lessonId)).toEqual(["a"]);
  });
});
