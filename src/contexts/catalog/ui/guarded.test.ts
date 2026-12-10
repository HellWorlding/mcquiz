import { afterEach, describe, expect, it, vi } from "vitest";
import { guarded } from "./guarded";

afterEach(() => vi.restoreAllMocks());

describe("guarded", () => {
  it("성공은 ok", async () => {
    expect(await guarded(async () => 3)).toEqual({ ok: true, data: 3 });
  });
  it("던지면 고정 문구 err 로 바꾸고 상세는 로그로만 남긴다", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await guarded(async () => {
      throw new Error('relation "catalog.questions" timeout');
    });
    expect(r).toEqual({ ok: false, error: "조회에 실패했습니다" });
    expect(log).toHaveBeenCalledOnce();
  });
});
