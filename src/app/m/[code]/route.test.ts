import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const CODE_ME = "aaaaBBBBccccDDDD";
const CODE_NEAR = "eeeeFFFFgggg_-HH";

/** env 는 import 때 읽으므로 환경변수를 넣은 뒤 모듈을 새로 불러온다 */
async function call(code: string) {
  vi.resetModules();
  vi.stubEnv("GA_GROUP_CODES", `${CODE_ME}:me,${CODE_NEAR}:near`);
  const { GET } = await import("./route");
  return GET(new NextRequest(`https://mcquiz.site/m/${code}`), { params: Promise.resolve({ code }) });
}

afterEach(() => vi.unstubAllEnvs());

describe("/m/<코드> 기기 구분", () => {
  it("맞는 코드는 구분 쿠키(httpOnly·Secure·Lax)를 남기고 첫 화면으로 보낸다", async () => {
    const res = await call(CODE_ME);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://mcquiz.site/");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^mcq_aud=me;/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect((await call(CODE_NEAR)).headers.get("set-cookie")).toMatch(/^mcq_aud=near;/);
  });
  it("모르는 코드는 쿠키 없이 같은 곳으로 보낸다 (맞는지 알려 주지 않는다)", async () => {
    const res = await call("zzzzYYYYxxxxWWWW");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://mcquiz.site/");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
  it("reset 은 쿠키를 지운다", async () => {
    const res = await call("reset");
    expect(res.headers.get("location")).toBe("https://mcquiz.site/");
    expect(res.headers.get("set-cookie") ?? "").toMatch(/^mcq_aud=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  });
});
