import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import { IMAGE_MAX_BYTES, IMAGE_URL_TTL_SECONDS } from "../domain/lesson-images";
import { fakeDeps, learner } from "./fakes.test-util";
import { createImageUpload, lessonPageImages } from "./images";
import type { ImageDeps, ImageRepo } from "./ports";

const S = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const P1 = `${S}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
const P2 = `${S}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg`;
const FOREIGN = `${OTHER}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png`;

const body = `## 첫 쪽\n![하나](mcq-image:${P1})\n\n## 둘째 쪽\n![둘](mcq-image:${P2})\n![남의 것](mcq-image:${FOREIGN})\n![외부](https://evil.example/x.png)`;
const lesson: Lesson = { id: "l1", subjectId: S, unitId: "u1", trackId: null, title: "지어낸 레슨", status: "published", version: 1, updatedAt: "2026-12-13T00:00:00Z", bodyMd: body, createdBy: null };

function fakeImages(opts: { editor?: boolean; existing?: string[] } = {}) {
  const calls = { signed: [] as { paths: string[]; ttl: number }[], uploads: [] as string[] };
  const images: ImageRepo = {
    async createUploadUrl(path) {
      if (!opts.editor) return null;
      calls.uploads.push(path);
      return { path, token: "tok" };
    },
    async signedUrls(paths, ttl) {
      calls.signed.push({ paths, ttl });
      return Object.fromEntries(paths.filter((p) => (opts.existing ?? [P1, P2]).includes(p)).map((p) => [p, `https://signed.test/${p}?t=1`]));
    },
  };
  return { images, calls };
}
const deps = (user: typeof learner | null, o: { editor?: boolean; existing?: string[]; lessons?: Lesson[] } = {}) => {
  const f = fakeImages(o);
  const d: ImageDeps = { ...fakeDeps(user, { lessons: o.lessons ?? [lesson], editor: o.editor }), images: f.images };
  return { d, calls: f.calls };
};

describe("lessonPageImages", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await lessonPageImages(deps(null).d, { lessonId: "l1", page: 1 })).ok).toBe(false);
  });
  it("그 쪽의 참조만 한 번에 서명한다 (10분)", async () => {
    const { d, calls } = deps(learner);
    const r = await lessonPageImages(d, { lessonId: "l1", page: 2 });
    expect(r).toEqual({ ok: true, data: { page: 2, pageCount: 2, urls: { [P2]: `https://signed.test/${P2}?t=1` }, blocked: ["https://evil.example/x.png"], unavailable: [FOREIGN] } });
    expect(calls.signed).toEqual([{ paths: [P2], ttl: IMAGE_URL_TTL_SECONDS }]);
  });
  it("그림이 없는 쪽은 저장소를 부르지 않는다", async () => {
    const { d, calls } = deps(learner, { lessons: [{ ...lesson, bodyMd: "## 글뿐\n그림 없음" }] });
    const r = await lessonPageImages(d, { lessonId: "l1", page: 1 });
    expect(r.ok && r.data.urls).toEqual({});
    expect(calls.signed).toEqual([]);
  });
  it("서명되지 않은(없거나 권한 없는) 그림은 unavailable 로 알린다", async () => {
    const { d } = deps(learner, { existing: [] });
    const r = await lessonPageImages(d, { lessonId: "l1", page: 1 });
    expect(r.ok && r.data.urls).toEqual({});
    expect(r.ok && r.data.unavailable).toEqual([P1]);
  });
  it("읽을 수 없는 레슨·범위 밖 쪽은 실패", async () => {
    expect((await lessonPageImages(deps(learner, { lessons: [] }).d, { lessonId: "l1", page: 1 })).ok).toBe(false);
    for (const page of [0, 3, 1.5, NaN]) expect((await lessonPageImages(deps(learner).d, { lessonId: "l1", page })).ok).toBe(false);
  });
  it("저장소 예외는 Result 실패로 바꾼다", async () => {
    const { d } = deps(learner);
    d.images.signedUrls = async () => { throw new Error("storage down"); };
    expect((await lessonPageImages(d, { lessonId: "l1", page: 1 })).ok).toBe(false);
  });
});

describe("createImageUpload", () => {
  const input = { subjectId: S, mime: "image/png", size: 1000 };
  it("로그인하지 않으면 거부", async () => {
    expect((await createImageUpload(deps(null, { editor: true }).d, input)).ok).toBe(false);
  });
  it("편집자가 아니면 서명 주소를 만들지 않는다", async () => {
    const { d, calls } = deps(learner);
    const r = await createImageUpload(d, input);
    expect(r.ok).toBe(false);
    expect(calls.uploads).toEqual([]);
  });
  it("편집자는 과목 폴더 아래 새 경로와 본문에 붙일 참조를 받는다", async () => {
    const { d, calls } = deps(learner, { editor: true });
    const r = await createImageUpload(d, input, () => "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    const path = `${S}/dddddddd-dddd-4ddd-8ddd-dddddddddddd.png`;
    expect(r).toEqual({ ok: true, data: { path, ref: `mcq-image:${path}`, token: "tok", mime: "image/png" } });
    expect(calls.uploads).toEqual([path]);
  });
  it("형식·크기 위반은 편집자여도 거부", async () => {
    const { d, calls } = deps(learner, { editor: true });
    expect((await createImageUpload(d, { ...input, mime: "image/svg+xml" })).ok).toBe(false);
    expect((await createImageUpload(d, { ...input, size: IMAGE_MAX_BYTES + 1 })).ok).toBe(false);
    expect(calls.uploads).toEqual([]);
  });
  it("저장소가 거부(null)하면 권한 없음으로 본다", async () => {
    const { d } = deps(learner, { editor: true });
    d.images.createUploadUrl = async () => null;
    expect((await createImageUpload(d, input)).ok).toBe(false);
  });
});
