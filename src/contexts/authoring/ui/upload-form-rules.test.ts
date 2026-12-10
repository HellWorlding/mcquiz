import { describe, expect, it } from "vitest";
import { validateBrief } from "../domain/brief";
import { t } from "@/shared/i18n/messages";
import { checkFile, displayEstimate, errorKey, DIFFICULTY_PRESETS } from "./upload-form-rules";

const info = { maxBytes: 1000, extensions: ["pdf", "md", "txt"] };

describe("checkFile", () => {
  it("파일 없음은 통과(제출 때 따로 안내)", () => expect(checkFile(null, info)).toBeNull());
  it("빈 파일", () => expect(checkFile({ name: "a.pdf", size: 0 }, info)).toBe("empty"));
  it("상한 초과", () => expect(checkFile({ name: "a.pdf", size: 1001 }, info)).toBe("too_large"));
  it("상한 딱 맞으면 통과", () => expect(checkFile({ name: "a.pdf", size: 1000 }, info)).toBeNull());
  it("종류 오류·확장자 없음", () => {
    expect(checkFile({ name: "a.exe", size: 5 }, info)).toBe("unsupported");
    expect(checkFile({ name: "noext", size: 5 }, info)).toBe("unsupported");
  });
  it("대문자 확장자", () => expect(checkFile({ name: "A.PDF", size: 5 }, info)).toBeNull());
});

describe("errorKey", () => {
  it("서버 코드는 ko/en 문구로 번역된다", () => {
    for (const c of ["too_large", "daily_cap", "guest", "unavailable", "concurrent", "count", "delimiter"]) {
      expect(errorKey(c)).toBe(`authoring.upload.err.${c}`);
      expect(t("en", errorKey(c), { mb: 4, max: 30 })).not.toMatch(/[가-힣]/);
    }
  });
  it("extension_mismatch 는 unsupported, 모르는 코드는 generic", () => {
    expect(errorKey("extension_mismatch")).toBe("authoring.upload.err.unsupported");
    expect(errorKey("zzz")).toBe("authoring.upload.err.generic");
    expect(errorKey("__proto__")).toBe("authoring.upload.err.generic");
  });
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
