import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { fakeDeps, learner } from "../application/fakes.test-util";
import type { ImageDeps } from "../application/ports";
import { getLessonPrintView } from "../application/print";
import { withoutHiddenLessons } from "./print-hidden";

const S = "11111111-1111-4111-8111-111111111111";
const P = `${S}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
const units: SummaryUnitRef[] = [
  { id: "u1", parentId: null, no: null, title: "1장", sort: 1 },
  { id: "u2", parentId: null, no: null, title: "2장", sort: 2 },
];
const mk = (id: string, unitId: string, bodyMd = "## 본문"): Lesson => ({ id, subjectId: S, unitId, trackId: null, title: `레슨 ${id}`, status: "published", version: 1, updatedAt: "", bodyMd, createdBy: null });

function deps(lessons: Lesson[]) {
  const signed: string[][] = [];
  const d: ImageDeps = {
    ...fakeDeps(learner, { lessons }),
    images: {
      createUploadUrl: async () => null,
      async signedUrls(paths) {
        signed.push(paths);
        return Object.fromEntries(paths.map((p) => [p, `https://signed.test/${p}`]));
      },
    },
  };
  return { d, signed };
}

describe("withoutHiddenLessons (레슨 인쇄 개인 숨기기, D-053)", () => {
  it("숨긴 단원의 레슨은 인쇄에서 빠지고 그 그림도 서명하지 않는다", async () => {
    const { d, signed } = deps([mk("a", "u1"), mk("b", "u2", `![그림](mcq-image:${P})`)]);
    const r = await getLessonPrintView(withoutHiddenLessons(d, new Set(["u2"])), { subjectId: S, units });
    expect(r.ok && r.data.lessons.map((l) => l.id)).toEqual(["a"]);
    expect(signed).toEqual([]);
  });
  it("숨긴 것이 없으면 deps 를 그대로 돌려준다", () => {
    const { d } = deps([mk("a", "u1")]);
    expect(withoutHiddenLessons(d, new Set())).toBe(d);
  });
  it("모든 단원을 숨기면 빈 인쇄가 된다", async () => {
    const { d } = deps([mk("a", "u1"), mk("b", "u2")]);
    const r = await getLessonPrintView(withoutHiddenLessons(d, new Set(["u1", "u2"])), { subjectId: S, units });
    expect(r.ok && r.data.lessons).toEqual([]);
  });
});
