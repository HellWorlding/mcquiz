import { describe, expect, it } from "vitest";
import { checkScore, completionKey, isFullRound, progressErrorKey, settleSaves, wrongIds, type PendingSave } from "./lesson-check";

const answers = { a: { selectedOrd: 1, correct: true }, b: { selectedOrd: 2, correct: false }, c: { selectedOrd: 3, correct: false } };

describe("lesson-check", () => {
  it("틀린 문항은 푼 순서대로, 안 푼 문항은 틀린 것으로 세지 않는다", () => {
    expect(wrongIds(["c", "a", "b", "d"], answers)).toEqual(["c", "b"]);
    expect(checkScore(["a", "b", "c", "d"], answers)).toEqual({ correct: 1, total: 4 });
  });
  it("모든 확인 문항을 담은 바퀴만 한 바퀴", () => {
    expect(isFullRound(["a", "b", "c"], ["c", "b", "a"])).toBe(true);
    expect(isFullRound(["b"], ["a", "b"])).toBe(false);
    expect(isFullRound([], [])).toBe(false);
  });
  it("알려진 오류 코드만 문구 키로 옮기고 나머지는 일반 문구", () => {
    expect(progressErrorKey("lesson_not_found")).toBe("lesson.error.lesson_not_found");
    expect(progressErrorKey("no_check_questions")).toBe("lesson.error.no_check_questions");
    expect(progressErrorKey("login_required")).toBe("lesson.error.not_authenticated");
    expect(progressErrorKey("invalid_page")).toBe("lesson.error.invalid_page");
    expect(progressErrorKey('new row violates row-level security policy for table "lesson_progress"')).toBe("lesson.error.generic");
  });
  it("수료 이유별 문구 키", () => {
    expect(completionKey("all_correct")).toBe("lesson.completed_all_correct");
    expect(completionKey("repeat5")).toBe("lesson.completed_repeat5");
    expect(completionKey(null)).toBe("lesson.completed_read");
  });
});

describe("settleSaves", () => {
  const entry = (ok: boolean): PendingSave<string> => ({ payload: "p", promise: Promise.resolve(ok) });
  it("모두 성공이면 true 이고 맵이 비며 다시 보내지 않는다", async () => {
    const saves = new Map([["a", entry(true)], ["b", entry(true)]]);
    let sent = 0;
    expect(await settleSaves(saves, async () => (sent++, true))).toBe(true);
    expect(saves.size).toBe(0);
    expect(sent).toBe(0);
  });
  it("실패한 저장은 다시 보내 성공하면 통과한다", async () => {
    const saves = new Map([["a", entry(false)]]);
    expect(await settleSaves(saves, async () => true)).toBe(true);
    expect(saves.size).toBe(0);
  });
  it("다시 보내도 실패하면 false 이고 그 저장은 남는다 (완료 요청을 보내면 안 된다)", async () => {
    const saves = new Map([["a", entry(false)], ["b", entry(true)]]);
    expect(await settleSaves(saves, async () => false)).toBe(false);
    expect([...saves.keys()]).toEqual(["a"]);
    // 다음 시도에서 성공하면 통과
    expect(await settleSaves(saves, async () => true)).toBe(true);
    expect(saves.size).toBe(0);
  });
});
