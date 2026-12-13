import { describe, expect, it } from "vitest";
import { replaceImages } from "./lesson-markdown";

const ph = (alt: string) => (alt ? `그림: ${alt}` : "그림");

describe("replaceImages", () => {
  it("mcq-image 참조와 외부 주소 그림을 모두 글자 자리 표시로 바꾼다", () => {
    expect(replaceImages("앞 ![지어낸 도표](mcq-image:abc) 뒤", ph)).toBe("앞 *그림: 지어낸 도표* 뒤");
    expect(replaceImages("![](https://example.com/a.png)", ph)).toBe("*그림*");
    expect(replaceImages('![x](https://example.com/a(1).png "제목")', ph)).toBe("*그림: x*");
  });
  it("참조식 그림과 한 줄의 여러 그림도 바꾼다", () => {
    expect(replaceImages("![a][r] 그리고 ![b]", ph)).toBe("*그림: a* 그리고 *그림: b*");
    expect(replaceImages("![a](u1)![b](u2)", ph)).toBe("*그림: a**그림: b*");
  });
  it("자리 표시 글자는 마크다운으로 해석되지 않게 이스케이프한다", () => {
    expect(replaceImages("![*굵게* <b>](u)", ph)).toBe("*그림: \\*굵게\\* \\<b\\>*");
  });
  it("코드 울타리 안과 그림이 아닌 링크는 그대로 둔다", () => {
    const md = "```\n![a](u)\n```\n[링크](https://example.com)\n~~~\n![b](u)\n~~~";
    expect(replaceImages(md, ph)).toBe(md);
    expect(replaceImages("```\n![a](u)\n```\n![b](u)", ph)).toBe("```\n![a](u)\n```\n*그림: b*");
  });
});

describe("replaceImages: 서명 URL 맵", () => {
  const P = "11111111-1111-4111-8111-111111111111/a1.png";
  const urls = { [P]: "https://example.test/sign/x.png?token=t" };
  it("맵에 있는 mcq-image 경로만 그림으로, src 는 맵의 값", () => {
    expect(replaceImages(`![도표](mcq-image:${P})`, ph, urls)).toBe("![도표](<https://example.test/sign/x.png?token=t>)");
  });
  it("맵에 없거나(unavailable) 다른 모양의 주소는 맵이 있어도 자리 표시", () => {
    expect(replaceImages(`![a](mcq-image:${P.replace("a1", "zz")})`, ph, urls)).toBe("*그림: a*");
    expect(replaceImages(`![a](MCQ-IMAGE:${P})`, ph, urls)).toBe("*그림: a*");
    expect(replaceImages("![a](https://example.com/a.png)", ph, urls)).toBe("*그림: a*");
    expect(replaceImages(`![a][r]\n\n[r]: mcq-image:${P}`, ph, urls)).toBe(`*그림: a*\n\n[r]: mcq-image:${P}`);
  });
  it("프로토타입 키(__proto__)로는 못 꺼낸다", () => {
    expect(replaceImages("![a](mcq-image:__proto__)", ph, urls)).toBe("*그림: a*");
  });
});

describe("replaceImages: 줄바꿈·중첩 괄호·참조형 우회", () => {
  it("alt 안의 줄바꿈 두 가지도 한 그림으로 보고 바꾼다", () => {
    expect(replaceImages("![a\nb](https://evil.test/x.png)", ph)).toBe("*그림: a b*");
    expect(replaceImages("![a\n](https://evil.test/x.png)", ph)).toBe("*그림: a*");
    expect(replaceImages("앞 ![\n](https://evil.test/x.png) 뒤", ph)).toBe("앞 *그림* 뒤");
  });
  it("주소 안의 줄바꿈·중첩 괄호도 통과하지 못한다", () => {
    expect(replaceImages("![a](https://evil.test/\nx(1).png)", ph)).toBe("*그림: a*");
    expect(replaceImages("![a](https://evil.test/x(1)(2).png)", ph)).not.toContain("evil");
  });
  it("참조형은 정의가 줄바꿈 뒤에 있어도 자리 표시", () => {
    expect(replaceImages("![a\nb][r]\n\n[r]: https://evil.test/x.png", ph)).toBe("*그림: a b*\n\n[r]: https://evil.test/x.png");
  });
  it("코드 울타리 앞뒤의 그림은 각각 바꾸고 울타리 안은 둔다", () => {
    expect(replaceImages("![a](u)\n```\n![b](u)\n```\n![c](u)", ph)).toBe("*그림: a*\n```\n![b](u)\n```\n*그림: c*");
  });
});

describe("replaceImages: 닫히지 않은 그림 문법을 되풀이해도 선형 시간", () => {
  it("![ 8만 번도 바로 끝난다", () => {
    const t0 = Date.now();
    const body = "![".repeat(80_000);
    expect(replaceImages(body, ph)).toBe(body);
    expect(replaceImages("![![".repeat(20_000) + "]", ph).length).toBeGreaterThan(0);
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it("정상 그림은 닫히지 않은 앞부분 뒤에서도 바뀐다", () => {
    expect(replaceImages("![ 앞 ![a](https://evil.test/x.png) 뒤", ph)).not.toContain("evil");
    expect(replaceImages("![ 앞\n\n![b](https://evil.test/x.png) 뒤", ph)).toBe("![ 앞\n\n*그림: b* 뒤");
  });
});
