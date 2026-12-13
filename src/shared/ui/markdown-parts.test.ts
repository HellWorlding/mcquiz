import { describe, expect, it } from "vitest";
import { blockComponents, inlineComponents, withImageGate } from "./markdown-parts";

describe("withImageGate", () => {
  it("같은 base·allow 면 같은 components (img 렌더러가 렌더마다 바뀌지 않는다)", () => {
    const allow = (s: string) => s;
    expect(withImageGate(blockComponents, allow)).toBe(withImageGate(blockComponents, allow));
    expect(withImageGate(blockComponents, allow).img).toBe(withImageGate(blockComponents, allow).img);
  });
  it("base 나 allow 가 다르면 다른 객체", () => {
    const allow = (s: string) => s;
    expect(withImageGate(inlineComponents, allow)).not.toBe(withImageGate(blockComponents, allow));
    expect(withImageGate(blockComponents, (s) => s)).not.toBe(withImageGate(blockComponents, allow));
  });
});
