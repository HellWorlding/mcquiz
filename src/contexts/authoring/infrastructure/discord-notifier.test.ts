import { describe, expect, it, vi } from "vitest";
import { discordNotifier, sanitizeAlertText } from "./discord-notifier";

const payload = { setId: "set-1", ownerIdHash: "abc123", title: "기본 세트" };
const okFetch = () => vi.fn(async () => new Response(null, { status: 204 }));

describe("discordNotifier", () => {
  it("URL 이 없으면 호출 0", async () => {
    const f = okFetch();
    await discordNotifier({ url: "", fetch: f as unknown as typeof fetch }).publishRequested(payload);
    expect(f).not.toHaveBeenCalled();
  });

  it("페이로드에 본문·이메일이 없고 allowed_mentions 가 비어 있다 (UG17)", async () => {
    const f = okFetch();
    await discordNotifier({ url: "https://x.test/h", fetch: f as unknown as typeof fetch }).publishRequested(payload);
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(["allowed_mentions", "content", "flags"])
    expect(body.flags).toBe(4);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toContain("기본 세트");
    expect(body.content).not.toMatch(/@\w+\.\w+/);
  });

  it("실패·타임아웃이어도 던지지 않는다", async () => {
    const boom = vi.fn(async () => { throw new Error("net"); });
    await expect(discordNotifier({ url: "https://x.test/h", fetch: boom as unknown as typeof fetch }).publishRequested(payload)).resolves.toBeUndefined();
    const slow = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_r, rej) => {
      init.signal?.addEventListener("abort", () => rej(new Error("abort")));
    }));
    await expect(discordNotifier({ url: "https://x.test/h", fetch: slow as unknown as typeof fetch, timeoutMs: 10 }).publishRequested(payload)).resolves.toBeUndefined();
    const bad = vi.fn(async () => new Response("no", { status: 500 }));
    await expect(discordNotifier({ url: "https://x.test/h", fetch: bad as unknown as typeof fetch }).publishRequested(payload)).resolves.toBeUndefined();
  });

  it("멘션 무력화", async () => {
    const f = okFetch();
    await discordNotifier({ url: "https://x.test/h", fetch: f as unknown as typeof fetch }).publishRequested({ ...payload, title: "@everyone <@123> <@&9> @here" });
    const body = JSON.parse(((f.mock.calls[0] as unknown as [string, RequestInit])[1].body) as string);
    expect(body.content).not.toContain("@");
    expect(body.content).not.toMatch(/<|>/);
  });

  it("긴 제목은 80자로 잘리고 줄바꿈이 사라진다", () => {
    const s = sanitizeAlertText("가".repeat(200) + "\n끝");
    expect(Array.from(s)).toHaveLength(80);
    expect(sanitizeAlertText("a\nb")).toBe("a b");
  });

  it("링크·bidi·제로폭 무력화, 429 는 조용히 무시", async () => {
    expect(sanitizeAlertText("보세요 https://evil.example/x?a=1 끝")).not.toContain("://");
    expect(sanitizeAlertText("파일 ftp://files.example/a.zip 받기")).not.toContain("://");
    expect(sanitizeAlertText("방문 www.evil.example/path 끝")).not.toContain("www.");
    expect(sanitizeAlertText("join discord.gg/abc123")).not.toContain("discord.gg");
    expect(sanitizeAlertText("초대 discord.com/invite/abc123")).not.toContain("discord.com");
    expect(sanitizeAlertText("[click](https://evil.example)")).not.toMatch(/\]\(|:\/\//);
    expect(sanitizeAlertText("a\u202Eb\u200Bc\u0085d")).toBe("a b c d");
    const f = vi.fn(async () => new Response("rate", { status: 429 }));
    await expect(discordNotifier({ url: "https://x.test/h", fetch: f as unknown as typeof fetch }).publishRequested(payload)).resolves.toBeUndefined();
  });

  it("스킴 없는 도메인은 점을 U+2024 로 바꿔 링크가 되지 않게 하되 과목명은 읽힌다", () => {
    expect(sanitizeAlertText("ASP.NET 입문")).toBe("ASP\u2024NET 입문");
    expect(sanitizeAlertText("Vue.js")).toBe("Vue\u2024js");
    expect(sanitizeAlertText("Node.io")).toBe("Node\u2024io");
    for (const t of ["evil.com", "evil.com/login 점검", "bit.ly/x", "t.me/x", "evil.xyz"]) {
      expect(sanitizeAlertText(t)).not.toMatch(/\p{L}\.\p{L}/u);
    }
    expect(sanitizeAlertText("버전 3.14")).toBe("버전 3.14");
  });
});
