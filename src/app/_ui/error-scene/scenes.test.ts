import { describe, expect, it } from "vitest";
import { DISPLAY_GLYPHS } from "./display-glyphs";
import { forbiddenScene, notFoundScene, serverErrorScene, stallScene, unauthorizedScene, unavailableScene } from "./scenes";

const noop = () => {};

describe("오류 화면 큰 글꼴", () => {
  it("모든 제목·숫자의 글자가 잘라 둔 글꼴 파일에 들어 있다", () => {
    const scenes = [
      notFoundScene(null),
      unauthorizedScene(null),
      forbiddenScene(null, noop, null),
      serverErrorScene(null, noop, noop),
      unavailableScene({ online: true, auto: true, left: 3 }, noop),
      unavailableScene({ online: false, auto: false, left: 3 }, noop),
      stallScene(noop),
    ];
    const missing = scenes.flatMap((s) => [...`${s.number ?? s.kind}${s.title}`]).filter((ch) => !DISPLAY_GLYPHS.includes(ch));
    expect(missing).toEqual([]);
  });
});
