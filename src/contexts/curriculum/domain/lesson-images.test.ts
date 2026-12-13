import { describe, expect, it } from "vitest";
import { IMAGE_MAX_BYTES, extractImageRefs, imagePathOf, imageRefOf, planImageUpload, refsForSubject } from "./lesson-images";

const S = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";

describe("extractImageRefs", () => {
  it("mcq-image: 참조만 모으고 중복은 한 번만 낸다", () => {
    const md = `본문\n\n![그림 하나](mcq-image:${S}/${F}.png)\n\n![](mcq-image:${S}/${F}.png "제목")\n![둘](mcq-image:${S}/a.webp)`;
    const r = extractImageRefs(md);
    expect(r.paths).toEqual([`${S}/${F}.png`, `${S}/a.webp`]);
    expect(r.blocked).toEqual([]);
  });
  it("외부 http(s)·프로토콜 상대·data·상대 경로 그림은 막는다", () => {
    const md = "![a](https://evil.example/x.png)\n![b](http://x/y.gif)\n![c](//cdn/z.png)\n![d](data:image/png;base64,AAAA)\n![e](./local.png)\n![f](  HTTPS://UP.example/a.png )";
    const r = extractImageRefs(md);
    expect(r.paths).toEqual([]);
    expect(r.blocked).toHaveLength(6);
  });
  it("HTML img 태그의 src 도 같은 규칙을 따른다", () => {
    const r = extractImageRefs(`<img src="https://evil/x.png"> <img alt=a src='mcq-image:${S}/${F}.jpg'>`);
    expect(r.paths).toEqual([`${S}/${F}.jpg`]);
    expect(r.blocked).toEqual(["https://evil/x.png"]);
  });
  it("코드 울타리·인라인 코드 안의 예시는 참조로 보지 않는다", () => {
    const md = "```\n![a](mcq-image:" + S + "/a.png)\n```\n`![b](mcq-image:" + S + "/b.png)`\n~~~\n![c](https://x/c.png)\n~~~";
    expect(extractImageRefs(md)).toEqual({ paths: [], blocked: [] });
  });
  it("괄호가 든 경로는 첫 닫는 괄호에서 끊는다", () => {
    expect(extractImageRefs(`![a](mcq-image:${S}/a.png)(뒤)`).paths).toEqual([`${S}/a.png`]);
  });
});

describe("imagePathOf / imageRefOf", () => {
  it("형식이 맞는 경로만 받는다", () => {
    expect(imagePathOf(`mcq-image:${S}/${F}.png`)).toBe(`${S}/${F}.png`);
    expect(imagePathOf(`mcq-image:${S}/a.PNG`)).toBeNull();
    expect(imagePathOf(`mcq-image:${S}/../x.png`)).toBeNull();
    expect(imagePathOf(`mcq-image:${S}/a/b.png`)).toBeNull();
    expect(imagePathOf(`mcq-image:not-a-uuid/a.png`)).toBeNull();
    expect(imagePathOf(`mcq-image:${S}/a.svg`)).toBeNull();
    expect(imagePathOf("https://x/a.png")).toBeNull();
  });
  it("경로를 참조 문자열로", () => expect(imageRefOf(`${S}/a.png`)).toBe(`mcq-image:${S}/a.png`));
});

describe("refsForSubject", () => {
  it("다른 과목 폴더를 가리키는 참조는 서명 대상에서 뺀다", () => {
    const other = "33333333-3333-4333-8333-333333333333";
    expect(refsForSubject([`${S}/a.png`, `${other}/b.png`], S)).toEqual({ paths: [`${S}/a.png`], foreign: [`${other}/b.png`] });
  });
});

describe("planImageUpload", () => {
  const ok = { subjectId: S, mime: "image/png", size: 1000 };
  it("과목 폴더 아래 새 이름과 확장자를 정한다", () => {
    const r = planImageUpload(ok, () => F);
    expect(r).toEqual({ ok: true, data: { path: `${S}/${F}.png`, ref: `mcq-image:${S}/${F}.png`, mime: "image/png" } });
  });
  it.each([["image/jpeg", "jpg"], ["image/webp", "webp"], ["image/gif", "gif"]])("%s -> .%s", (mime, ext) => {
    const r = planImageUpload({ ...ok, mime }, () => F);
    expect(r.ok && r.data.path.endsWith(`.${ext}`)).toBe(true);
  });
  it("허용 밖 MIME·0바이트·크기 초과·잘못된 과목 id 는 거부한다", () => {
    expect(planImageUpload({ ...ok, mime: "image/svg+xml" }, () => F).ok).toBe(false);
    expect(planImageUpload({ ...ok, mime: "text/html" }, () => F).ok).toBe(false);
    expect(planImageUpload({ ...ok, size: 0 }, () => F).ok).toBe(false);
    expect(planImageUpload({ ...ok, size: IMAGE_MAX_BYTES + 1 }, () => F).ok).toBe(false);
    expect(planImageUpload({ ...ok, size: IMAGE_MAX_BYTES }, () => F).ok).toBe(true);
    expect(planImageUpload({ ...ok, subjectId: "../x" }, () => F).ok).toBe(false);
  });
});

describe("extractImageRefs: 선형 시간", () => {
  it("닫히지 않은 그림 문법을 수만 번 되풀이해도 바로 끝난다", () => {
    const t0 = Date.now();
    expect(extractImageRefs("![".repeat(80_000)).paths).toEqual([]);
    expect(extractImageRefs("![](".repeat(40_000)).paths).toEqual([]);
    expect(extractImageRefs("![![".repeat(20_000) + "]x").blocked).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it("앞에 깨진 문법이 있어도 뒤의 정상 그림은 찾는다", () => {
    const path = "00000000-0000-4000-8000-000000000000/a.png";
    expect(extractImageRefs(`![ ![x]y ![a](mcq-image:${path})`).paths).toEqual([path]);
  });
});
