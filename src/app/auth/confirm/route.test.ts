import { beforeEach, describe, expect, it, vi } from "vitest";

const exchange = vi.fn();
const verifyOtp = vi.fn();
const getClaims = vi.fn(async (): Promise<{ data: { claims: { sub: string } } | null }> => ({ data: null }));
vi.mock("@/shared/db/server", () => ({ sessionDb: async () => ({ auth: { exchangeCodeForSession: exchange, verifyOtp, getClaims } }) }));

import { GET } from "./route";

const loc = (r: Response) => r.headers.get("location");
describe("/auth/confirm code 분기", () => {
  beforeEach(() => { exchange.mockReset(); verifyOtp.mockReset(); });
  it("code 교환 성공 → next", async () => {
    exchange.mockResolvedValue({ error: null });
    expect(loc(await GET(new Request("https://q.example/auth/confirm?code=c&next=/saved")))).toBe("https://q.example/saved");
  });
  it("code 교환 성공해도 위험한 next 는 /", async () => {
    exchange.mockResolvedValue({ error: null });
    expect(loc(await GET(new Request("https://q.example/auth/confirm?code=c&next=/%09/evil.com")))).toBe("https://q.example/");
  });
  it("code 교환 실패 → /login?error=link", async () => {
    exchange.mockResolvedValue({ error: new Error("x") });
    expect(loc(await GET(new Request("https://q.example/auth/confirm?code=c")))).toBe("https://q.example/login?error=link");
  });
  it("실패했어도 이미 로그인돼 있으면(토큰 클레임 있음) 홈에서 안내", async () => {
    exchange.mockResolvedValue({ error: new Error("x") });
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: "u1" } } });
    expect(loc(await GET(new Request("https://q.example/auth/confirm?code=c")))).toBe("https://q.example/?error=link");
  });
});
