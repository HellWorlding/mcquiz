import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import { IMAGE_URL_TTL_SECONDS } from "../domain/lesson-images";
import type { SummaryUnitRef } from "../domain/summary";
import { fakeDeps, learner } from "./fakes.test-util";
import type { ImageDeps } from "./ports";
import { getLessonPrintView } from "./print";

const S = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const P1 = `${S}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
const P2 = `${S}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png`;
const FOREIGN = `${OTHER}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png`;
const units: SummaryUnitRef[] = [{ id: "u1", parentId: null, no: null, title: "1장", sort: 1 }];
const mk = (id: string, bodyMd: string, status: "published" | "draft" = "published"): Lesson => ({ id, subjectId: S, unitId: "u1", trackId: null, title: `레슨 ${id}`, status, version: 1, updatedAt: "", bodyMd, createdBy: null });

function deps(user: typeof learner | null, o: { lessons?: Lesson[]; editor?: boolean; failSign?: boolean } = {}) {
  const signed: { paths: string[]; ttl: number }[] = [];
  const d: ImageDeps = {
    ...fakeDeps(user, { lessons: o.lessons ?? [], editor: o.editor }),
    images: {
      createUploadUrl: async () => null,
      async signedUrls(paths, ttl) {
        if (o.failSign) throw new Error("storage down");
        signed.push({ paths, ttl });
        return Object.fromEntries(paths.map((p) => [p, `https://signed.test/${p}`]));
      },
    },
  };
  return { d, signed };
}

describe("getLessonPrintView", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await getLessonPrintView(deps(null).d, { subjectId: S, units })).ok).toBe(false);
  });
  it("여러 레슨의 그림을 과목 단위로 한 번에 서명한다 (중복 없음, 남의 과목 폴더는 뺀다)", async () => {
    const { d, signed } = deps(learner, { lessons: [mk("a", `## 가\n![하나](mcq-image:${P1})`), mk("b", `## 나\n![하나](mcq-image:${P1}) ![둘](mcq-image:${P2}) ![남](mcq-image:${FOREIGN})`)] });
    const r = await getLessonPrintView(d, { subjectId: S, units });
    expect(r.ok && r.data.lessons.map((l) => l.id)).toEqual(["a", "b"]);
    expect(signed).toEqual([{ paths: [P1, P2], ttl: IMAGE_URL_TTL_SECONDS }]);
    expect(r.ok && Object.keys(r.data.urls)).toEqual([P1, P2]);
  });
  it("그림이 없으면 저장소를 부르지 않는다", async () => {
    const { d, signed } = deps(learner, { lessons: [mk("a", "## 글뿐")] });
    expect((await getLessonPrintView(d, { subjectId: S, units })).ok).toBe(true);
    expect(signed).toEqual([]);
  });
  it("학습자에게는 초안이 없고, 편집자에게는 초안이 표시와 함께 있다", async () => {
    const lessons = [mk("a", "## 가", "draft"), mk("b", "## 나")];
    const learnerView = await getLessonPrintView(deps(learner, { lessons }).d, { subjectId: S, units });
    expect(learnerView.ok && learnerView.data).toMatchObject({ hasDraft: false, lessons: [{ id: "b" }] });
    const editorView = await getLessonPrintView(deps(learner, { lessons, editor: true }).d, { subjectId: S, units });
    expect(editorView.ok && editorView.data.hasDraft).toBe(true);
  });
  it("다른 과목의 레슨은 섞지 않는다", async () => {
    const { d } = deps(learner, { lessons: [{ ...mk("x", "## 남"), subjectId: OTHER }] });
    const r = await getLessonPrintView(d, { subjectId: OTHER, units });
    expect(r.ok && r.data.lessons).toHaveLength(1);
    const none = await getLessonPrintView(d, { subjectId: S, units });
    expect(none.ok && none.data.lessons).toEqual([]);
  });
  it("읽기·서명 실패는 오류 (DB 문구를 내보내지 않는다)", async () => {
    const a = await getLessonPrintView(deps(learner, { lessons: [mk("a", `![x](mcq-image:${P1})`)], failSign: true }).d, { subjectId: S, units });
    expect(a).toMatchObject({ ok: false });
    expect(!a.ok && a.error).not.toContain("storage");
  });
});
