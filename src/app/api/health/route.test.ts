import { describe, expect, it } from "vitest";
import { GET, HEAD } from "./route";

describe("/api/health", () => {
  it("ok 를 캐시 없이 돌려준다", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
  it("HEAD 는 본문 없이 200", () => {
    const res = HEAD();
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });
});
