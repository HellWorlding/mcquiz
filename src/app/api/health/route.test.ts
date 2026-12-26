import { describe, expect, it } from "vitest";
import { GET, dynamic } from "./route";

describe("/api/health", () => {
  it("ok 를 캐시 없이 돌려준다", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
  it("매번 함수가 돈다 (force-dynamic)", () => {
    expect(dynamic).toBe("force-dynamic");
  });
});
