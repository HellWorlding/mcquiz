import { describe, expect, it } from "vitest";
import { t, type MsgKey } from "@/shared/i18n/messages";
import { DISPLAY_GLYPHS } from "./display-glyphs";
import { forbiddenScene, notFoundScene, serverErrorScene, stallScene, unauthorizedScene, unavailableScene } from "./scenes";

const noop = () => {};

describe("오류 화면 큰 글꼴", () => {
  /** 잘라 둔 글꼴은 한국어 제목·숫자만 담는다. 영어 제목은 대체 굵은 글꼴로 보이므로 검사하지 않는다 */
  it("모든 한국어 제목·숫자의 글자가 잘라 둔 글꼴 파일에 들어 있다", () => {
    const ko = (key: MsgKey, vars?: Record<string, string | number>) => t("ko", key, vars);
    const scenes = [
      notFoundScene(ko, null),
      unauthorizedScene(ko, null),
      forbiddenScene(ko, null, noop, null),
      serverErrorScene(ko, null, noop, noop),
      unavailableScene(ko, { online: true, auto: true, left: 3 }, noop),
      unavailableScene(ko, { online: false, auto: false, left: 3 }, noop),
      stallScene(ko, noop),
    ];
    const missing = scenes.flatMap((s) => [...`${s.number ?? s.kind}${s.title}`]).filter((ch) => !DISPLAY_GLYPHS.includes(ch));
    expect(missing).toEqual([]);
  });
});
