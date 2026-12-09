import { describe, expect, it } from "vitest";
import { USER_JOB_KINDS, isUserJobKind } from "./job";

describe("authoring 골격", () => {
  it("작업 종류는 variant·upload 둘뿐", () => {
    expect(USER_JOB_KINDS).toEqual(["variant", "upload"]);
    expect(isUserJobKind("variant")).toBe(true);
    expect(isUserJobKind("batch")).toBe(false);
  });
});
