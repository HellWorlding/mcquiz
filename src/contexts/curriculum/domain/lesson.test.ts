import { describe, expect, it } from "vitest";
import {
  isContentStatus, lessonSlotKey, lessonsOfTrack, LESSON_BODY_MAX_BYTES, sortTracks, validateLessonBody, validateLessonTitle, validateTrackName, type Track,
} from "./lesson";

const track = (id: string, sort: number, level: number, name = id): Track => ({ id, subjectId: "s", name, level, sort });

describe("curriculum 도메인", () => {
  it("상태는 draft·published 만", () => {
    expect(isContentStatus("draft")).toBe(true);
    expect(isContentStatus("published")).toBe(true);
    expect(isContentStatus("archived")).toBe(false);
    expect(isContentStatus(null)).toBe(false);
  });

  it("트랙 이름·레슨 제목: 앞뒤 공백을 걷고, 빈 값·상한 초과는 거부", () => {
    expect(validateTrackName("  초급 ")).toEqual({ ok: true, data: "초급" });
    expect(validateTrackName(" ").ok).toBe(false);
    expect(validateTrackName("가".repeat(41)).ok).toBe(false);
    expect(validateLessonTitle("가".repeat(200)).ok).toBe(true);
    expect(validateLessonTitle("가".repeat(201)).ok).toBe(false);
  });

  it("레슨 본문은 UTF-8 200KB 까지 (한글 한 자 3바이트)", () => {
    expect(validateLessonBody("a".repeat(LESSON_BODY_MAX_BYTES)).ok).toBe(true);
    expect(validateLessonBody("a".repeat(LESSON_BODY_MAX_BYTES + 1)).ok).toBe(false);
    const r = validateLessonBody("가".repeat(70_000));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("206KB");
  });

  it("단원×트랙 한 칸: 기본 트랙(null)과 이름 있는 트랙은 다른 칸", () => {
    expect(lessonSlotKey("u1", null)).toBe("u1:default");
    expect(lessonSlotKey("u1", "t1")).not.toBe(lessonSlotKey("u1", null));
  });

  it("트랙은 sort → level → 이름 순, 한 트랙의 레슨만 고른다", () => {
    expect(sortTracks([track("c", 1, 2), track("b", 1, 1), track("a", 0, 9)]).map((t) => t.id)).toEqual(["a", "b", "c"]);
    const ls = [{ id: "1", trackId: null }, { id: "2", trackId: "t" }, { id: "3", trackId: null }];
    expect(lessonsOfTrack(ls, null).map((l) => l.id)).toEqual(["1", "3"]);
    expect(lessonsOfTrack(ls, "t").map((l) => l.id)).toEqual(["2"]);
  });
});
