import { describe, expect, it } from "vitest";
import { shouldRestoreFocus } from "./focus-restore";

const body = { n: "body" };
const saved = { n: "saved" };
describe("shouldRestoreFocus", () => {
  it("활성 요소가 null 이면 복원", () => expect(shouldRestoreFocus(null, body, saved)).toBe(true));
  it("body 면 복원", () => expect(shouldRestoreFocus(body, body, saved)).toBe(true));
  it("저장 직전 요소 자신(disabled 였다가 남은 경우)이면 복원", () => expect(shouldRestoreFocus(saved, body, saved)).toBe(true));
  it("다른 요소면 유지", () => expect(shouldRestoreFocus({ n: "other" }, body, saved)).toBe(false));
  it("되돌릴 요소가 없으면 복원 안 함", () => expect(shouldRestoreFocus(body, body, null)).toBe(false));
});
