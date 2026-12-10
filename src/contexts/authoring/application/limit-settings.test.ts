import { describe, expect, it } from "vitest";
import { err, ok } from "@/shared/result";
import { owner } from "./fakes.test-util";
import { getLimitSettings, monthStartUtc, updateLimitSettings, validateLimitSettings, type LimitSettings, type LimitSettingsDeps, type LimitSettingsPatch } from "./limit-settings";

const patch: LimitSettingsPatch = { globalMonthCapUsd: 15, userMonthCapUsd: 3, adminMonthCapUsd: 30, dailyVariantCap: 20, dailyUploadCap: 3, stopSwitch: false };
const admin = { ...owner, id: "a1", isAdmin: true };

function deps(user: LimitSettingsDeps["user"]) {
  const calls: string[] = [];
  const d: LimitSettingsDeps = {
    user,
    now: () => new Date("2026-12-15T10:00:00Z"),
    settings: {
      async read() { calls.push("read"); return ok<LimitSettings>({ ...patch, updatedAt: null }); },
      async update(id, p) { calls.push(`update:${id}`); return ok<LimitSettings>({ ...p, updatedAt: "t" }); },
      async monthUsage(from) { calls.push(`usage:${from.toISOString()}`); return ok({ totalUsd: 1 }); },
    },
  };
  return { d, calls };
}

describe("한도 설정 use case", () => {
  it("비관리자·게스트는 읽기·쓰기 모두 거부하고 포트를 부르지 않는다", async () => {
    for (const u of [owner, null]) {
      const { d, calls } = deps(u);
      expect((await getLimitSettings(d)).ok).toBe(false);
      expect((await updateLimitSettings(d, patch)).ok).toBe(false);
      expect(calls).toEqual([]);
    }
  });
  it("관리자는 설정과 이번 달(UTC 1일) 사용 금액을 읽는다", async () => {
    const { d, calls } = deps(admin);
    const r = await getLimitSettings(d);
    expect(r.ok && r.data.usage.totalUsd).toBe(1);
    expect(calls).toContain("usage:2026-12-01T00:00:00.000Z");
  });
  it("관리자 쓰기는 본인 id 로 저장한다", async () => {
    const { d, calls } = deps(admin);
    expect((await updateLimitSettings(d, { ...patch, stopSwitch: true })).ok).toBe(true);
    expect(calls).toEqual(["update:a1"]);
  });
  it("잘못된 값은 저장하지 않는다", async () => {
    const { d, calls } = deps(admin);
    for (const bad of [{ userMonthCapUsd: -1 }, { globalMonthCapUsd: NaN }, { adminMonthCapUsd: Infinity }, { dailyUploadCap: 1.5 }, { dailyVariantCap: 5000 }, { stopSwitch: "x" as never }]) {
      expect((await updateLimitSettings(d, { ...patch, ...bad })).ok).toBe(false);
    }
    expect(calls).toEqual([]);
  });
  it("null·비객체 입력은 예외 없이 err, 여분 키는 버린다", async () => {
    const { d, calls } = deps(admin);
    for (const bad of [null, undefined, "x", 3]) expect((await updateLimitSettings(d, bad)).ok).toBe(false);
    expect(calls).toEqual([]);
    const v = validateLimitSettings({ ...patch, extra: 1 });
    expect(v.ok && Object.keys(v.data).sort()).toEqual(Object.keys(patch).sort());
  });
  it("검사: 금액은 마이크로달러로 반올림", () => {
    const r = validateLimitSettings({ ...patch, userMonthCapUsd: 2.12345678 });
    expect(r.ok && r.data.userMonthCapUsd).toBe(2.123457);
  });
  it("포트 실패는 그대로 전달", async () => {
    const { d } = deps(admin);
    d.settings.read = async () => err("boom");
    expect(await getLimitSettings(d)).toEqual({ ok: false, error: "boom" });
  });
  it("월 시작은 UTC 1일 0시", () => {
    expect(monthStartUtc(new Date("2026-12-31T23:59:59Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
});
