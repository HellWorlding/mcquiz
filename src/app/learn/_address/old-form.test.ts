import { describe, expect, it } from "vitest";
import { isDocumentRequest, leaveToPage, oldFormOf, selfOrigin } from "./old-form";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const L = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const form = (path: string) => {
  const u = new URL(path, "http://x");
  return oldFormOf(u.pathname, u.searchParams);
};
const h = (m: Record<string, string>) => ({ get: (n: string) => m[n.toLowerCase()] ?? null });

describe("proxy 의 옛 주소 알아보기", () => {
  it("옛 과목 id 주소와 꼬리 (인쇄·레슨·요약 강)", () => {
    expect(form(`/learn/practice/${ID}`)).toEqual({ kind: "subject", mode: "practice", id: ID, rest: [] });
    expect(form(`/learn/summary/${ID}?unit=${L}`)).toEqual({ kind: "subject", mode: "summary", id: ID, rest: [] });
    expect(form(`/learn/practice/${ID}/print?units=a&mode=answers`)).toEqual({ kind: "subject", mode: "practice", id: ID, rest: ["print"] });
    expect(form(`/learn/roadmap/${ID}/lesson/${L}`)).toEqual({ kind: "subject", mode: "roadmap", id: ID, rest: ["lesson", L] });
    expect(form(`/learn/summary/${ID}/unit/${L}`)).toEqual({ kind: "subject", mode: "summary", id: ID, rest: ["unit", L] });
    expect(form(`/learn/exam/${ID.toUpperCase()}`)).toMatchObject({ kind: "subject", mode: "exam" });
  });

  it("옛 대분류 ?cat= 과 /subjects/<과목>", () => {
    expect(form("/learn/practice?cat=none")).toEqual({ kind: "category", mode: "practice", cat: "none" });
    expect(form(`/learn/roadmap?cat=${ID}&edit=hide`)).toEqual({ kind: "category", mode: "roadmap", cat: ID });
    expect(form(`/subjects/${ID}`)).toEqual({ kind: "subjects", segment: ID });
    expect(form("/subjects/database-internals")).toEqual({ kind: "subjects", segment: "database-internals" });
  });

  it("지금 주소·다른 화면은 잡지 않는다 (키워드가 빈 단원·레슨의 id 칸, 대분류 id 칸 + 과목 키워드 포함)", () => {
    for (const p of [
      "/",
      "/learn/practice",
      "/learn/practice?edit=hide",
      "/learn/practice?cat=",
      "/learn/hidden",
      "/learn/practice/cs",
      "/learn/practice/etc/database-internals",
      `/learn/summary/cs/database-internals/${L}`,
      `/learn/roadmap/cs/db/${L}/lesson/${L}`,
      `/learn/practice/${ID}/database-internals`,
      `/learn/practice/${ID}x`,
      `/learn/other/${ID}`,
      "/subjects",
      `/subjects/${ID}/x`,
      `/quiz?subject=${ID}`,
      `/learnx/practice/${ID}`,
    ]) expect(form(p), p).toBeNull();
  });

  it("문서 요청만: 화면 이동 RSC·미리 불러오기·GET 아닌 요청은 잡지 않는다", () => {
    expect(isDocumentRequest("GET", h({}))).toBe(true);
    expect(isDocumentRequest("HEAD", h({}))).toBe(true);
    expect(isDocumentRequest("POST", h({}))).toBe(false);
    expect(isDocumentRequest("GET", h({ rsc: "1" }))).toBe(false);
    expect(isDocumentRequest("GET", h({ "next-router-prefetch": "1" }))).toBe(false);
    expect(isDocumentRequest("GET", h({ purpose: "prefetch" }))).toBe(false);
    expect(isDocumentRequest("GET", h({ "sec-purpose": "prefetch;prerender" }))).toBe(false);
  });
});

describe("판정을 묻지 않는 길", () => {
  it("로드맵 게스트의 옛 주소는 화면에 맡긴다(로그인으로) — 공개·제한·없는 id 가 같은 길", () => {
    for (const p of [`/learn/roadmap/${ID}`, `/learn/roadmap/${ID}/print`, `/learn/roadmap/${ID}/lesson/${L}`, "/learn/roadmap?cat=none"]) {
      expect(leaveToPage(form(p)!, false), p).toBe(true);
      expect(leaveToPage(form(p)!, true), p).toBe(false);
    }
    expect(leaveToPage(form(`/learn/practice/${ID}`)!, false)).toBe(false);
    expect(leaveToPage(form(`/subjects/${ID}`)!, false)).toBe(false);
  });

  it("판정 처리기는 앱 자신의 호스트로만 부른다 (Host 머리글을 믿지 않는다)", () => {
    const u = (s: string) => new URL(s);
    expect(selfOrigin(u("https://mcquiz.site/learn/practice/x"), "mcquiz.site")).toBe("https://mcquiz.site");
    expect(selfOrigin(u("http://mcquiz.site:8080/x"), "mcquiz.site")).toBe("https://mcquiz.site");
    expect(selfOrigin(u("http://127.0.0.1:3100/x"), "127.0.0.1")).toBe("http://127.0.0.1:3100");
    expect(selfOrigin(u("http://localhost:3000/x"), "mcquiz.site")).toBe("http://localhost:3000");
    expect(selfOrigin(u("https://evil.example/x"), "mcquiz.site")).toBeNull();
    expect(selfOrigin(u("https://mcquiz.site.evil.example/x"), "mcquiz.site")).toBeNull();
  });
});
