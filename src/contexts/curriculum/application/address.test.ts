import { describe, expect, it } from "vitest";
import type { LessonMeta } from "../domain/lesson";
import { resolveLessonSegment, type LessonAddressDeps } from "./address";

const L1 = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const meta = (p: Partial<LessonMeta>): LessonMeta => ({ id: L1, subjectId: "s", unitId: "u1", trackId: null, title: "t", status: "published", version: 1, updatedAt: "", slug: "l01-architecture", ...p });

/** 인메모리 포트: lessons 는 읽을 수 있는 레슨만, history 는 `${unit}:${slug}` → id */
function deps(lessons: LessonMeta[], history: Record<string, string> = {}): LessonAddressDeps {
  return {
    lessonAddresses: {
      async lesson(unitId, seg) {
        return lessons.find((l) => l.id === seg || (l.unitId === unitId && l.slug === seg)) ?? null;
      },
      async oldSlug(unitId, slug) {
        return history[`${unitId}:${slug}`] ?? null;
      },
    },
  };
}

describe("레슨 칸 풀기", () => {
  it("지금 키워드면 exact, id 칸이면 지금 주소로", async () => {
    const d = deps([meta({})]);
    expect(await resolveLessonSegment(d, "u1", "l01-architecture")).toMatchObject({ ok: true, data: { exact: true, lesson: { id: L1 } } });
    expect(await resolveLessonSegment(d, "u1", L1)).toMatchObject({ ok: true, data: { exact: false } });
  });

  it("키워드가 빈 레슨은 id 칸이 지금 주소", async () => {
    expect(await resolveLessonSegment(deps([meta({ slug: null })]), "u1", L1)).toMatchObject({ ok: true, data: { exact: true } });
  });

  it("옛 키워드·다른 단원으로 옮긴 레슨은 지금 주소로, 없으면 null", async () => {
    const d = deps([meta({ unitId: "u2" })], { "u1:l01-old": L1 });
    expect(await resolveLessonSegment(d, "u1", "l01-old")).toMatchObject({ ok: true, data: { exact: false, lesson: { unitId: "u2" } } });
    expect(await resolveLessonSegment(d, "u1", "nope")).toEqual({ ok: true, data: null });
  });

  it("포트 오류는 Result 로", async () => {
    const d: LessonAddressDeps = { lessonAddresses: { lesson: () => Promise.reject(new Error("db down")), oldSlug: async () => null } };
    expect(await resolveLessonSegment(d, "u1", "x")).toEqual({ ok: false, error: "db down" });
  });
});
