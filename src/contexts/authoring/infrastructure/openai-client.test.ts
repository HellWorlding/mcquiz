import { describe, expect, it } from "vitest";
import { callOptions } from "./openai-client";

describe("callOptions", () => {
  it("예산이 없으면 기본값", () => expect(callOptions(undefined)).toEqual({ timeout: 30_000, maxRetries: 1 }));
  it("예산이 넉넉하면 재시도 유지", () => expect(callOptions(undefined, 70_000)).toEqual({ timeout: 30_000, maxRetries: 1 }));
  it("예산이 시도 시간 안이면 줄이고 재시도 안 함", () => expect(callOptions(undefined, 20_000)).toEqual({ timeout: 20_000, maxRetries: 0 }));
  it("예산이 재시도를 감당 못 하면 재시도 안 함", () => expect(callOptions(undefined, 45_000)).toEqual({ timeout: 30_000, maxRetries: 0 }));
  it("옵션 값을 존중한다", () => expect(callOptions({ timeoutMs: 5_000, maxRetries: 2 }, 15_000)).toEqual({ timeout: 5_000, maxRetries: 2 }));
});
