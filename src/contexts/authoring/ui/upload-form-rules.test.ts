import { describe, expect, it } from "vitest";
import { validateBrief } from "../domain/brief";
import { checkFile, displayEstimate, DIFFICULTY_PRESETS, type UploadFormInfo } from "./upload-form-rules";

const info: Pick<UploadFormInfo, "maxBytes" | "extensions" | "messages"> = {
  maxBytes: 1000,
  extensions: ["pdf", "md", "txt"],
  messages: { empty: "빈", too_large: "큼", unsupported: "종류" },
};

describe("checkFile", () => {
  it("파일 없음은 통과(제출 때 따로 안내)", () => expect(checkFile(null, info)).toBeNull());
  it("빈 파일", () => expect(checkFile({ name: "a.pdf", size: 0 }, info)).toBe("빈"));
  it("상한 초과", () => expect(checkFile({ name: "a.pdf", size: 1001 }, info)).toBe("큼"));
  it("상한 딱 맞으면 통과", () => expect(checkFile({ name: "a.pdf", size: 1000 }, info)).toBeNull());
  it("종류 오류·확장자 없음", () => {
    expect(checkFile({ name: "a.exe", size: 5 }, info)).toBe("종류");
    expect(checkFile({ name: "noext", size: 5 }, info)).toBe("종류");
  });
  it("대문자 확장자", () => expect(checkFile({ name: "A.PDF", size: 5 }, info)).toBeNull());
});

describe("displayEstimate", () => {
  it("단가 없으면 null", () => expect(displayEstimate(null, 10)).toBeNull());
  it("곱하고 센트로 반올림", () => expect(displayEstimate(0.0057, 10)).toBe(0.06));
  it("문항 수가 이상하면 null", () => {
    expect(displayEstimate(0.01, 0)).toBeNull();
    expect(displayEstimate(0.01, 1.5)).toBeNull();
  });
});

describe("난이도 프리셋", () => {
  it("모두 validateBrief 를 통과한다", () => {
    for (const mix of Object.values(DIFFICULTY_PRESETS)) expect(validateBrief({ mix }).ok).toBe(true);
  });
});
