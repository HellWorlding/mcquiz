import { describe, expect, it } from "vitest";
import { fakeContentDeps, learner, SUBJECT } from "../application/fakes.test-util";
import { makeContentHandlers } from "./content-handler";

const handlers = (user: typeof learner | null, editable = [SUBJECT]) => makeContentHandlers({ getDeps: async () => fakeContentDeps(user, { editable }).deps });
const post = (body: unknown, raw = false) => new Request("http://x/api/v2/content/import", { method: "POST", body: raw ? (body as string) : JSON.stringify(body) });
const DOC = `---\nsubject_id: ${SUBJECT}\n---\n# 결론\n지어낸 결론\n## 1장 > 가 절\n- ★ 말 — 뜻\n`;

describe("POST /api/v2/content/import", () => {
  it("로그인하지 않으면 401", async () => {
    expect((await handlers(null).importHandler(post({ kind: "summary", mode: "check", content: DOC }))).status).toBe(401);
  });
  it("권한 없는 반입은 403 (check·commit 모두)", async () => {
    for (const mode of ["check", "commit"]) {
      const res = await handlers(learner, []).importHandler(post({ kind: "summary", mode, content: DOC }));
      expect(res.status).toBe(403);
      expect((await res.json()).ok).toBe(false);
    }
  });
  it("권한이 있으면 200 과 보고", async () => {
    const res = await handlers(learner).importHandler(post({ kind: "summary", mode: "commit", content: DOC }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, report: { kind: "summary", action: "create", keywords: 1 } });
  });
  it("JSON 문서 객체도 받는다", async () => {
    const res = await handlers(learner).importHandler(post({ kind: "summary", mode: "check", subject_id: SUBJECT, content: { conclusion: "c" } }));
    expect(res.status).toBe(200);
  });
  it("본문이 JSON 이 아니거나 문서가 틀리면 400, 너무 크면 413", async () => {
    expect((await handlers(learner).importHandler(post("깨짐", true))).status).toBe(400);
    expect((await handlers(learner).importHandler(post({ kind: "summary", mode: "check", content: "# 결론\n글" }))).status).toBe(400); // subject 없음
    const big = post({ kind: "summary", mode: "check", content: "가".repeat(300_000) });
    expect((await handlers(learner).importHandler(big)).status).toBe(413);
  });
});

describe("GET /api/v2/content/export", () => {
  const get = (qs: string) => new Request(`http://x/api/v2/content/export?${qs}`);
  it("로그인 없음 401, 권한 없음 403", async () => {
    expect((await handlers(null).exportHandler(get(`kind=lesson&subject_id=${SUBJECT}`))).status).toBe(401);
    expect((await handlers(learner, []).exportHandler(get(`kind=lesson&subject_id=${SUBJECT}&format=md`))).status).toBe(403);
  });
  it("권한이 있으면 200 (빈 과목은 items 빈 배열), 인자가 틀리면 400", async () => {
    const res = await handlers(learner).exportHandler(get(`kind=lesson&subject_id=${SUBJECT}&format=json`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, kind: "lesson", format: "json", items: [], print_url: `/learn/roadmap/${SUBJECT}/print` });
    const sum = await handlers(learner).exportHandler(get(`kind=summary&subject_id=${SUBJECT}&format=md`));
    expect(await sum.json()).toMatchObject({ print_url: `/learn/summary/${SUBJECT}/print` });
    // 과목 주소 함수를 주면 MCP 와 같은 키워드 주소 (주소 2/4)
    const keyed = makeContentHandlers({ getDeps: async () => fakeContentDeps(learner, { editable: [SUBJECT] }).deps, subjectPath: async (m) => `/learn/${m}/cs/intro` });
    expect(await (await keyed.exportHandler(get(`kind=summary&subject_id=${SUBJECT}&format=md`))).json()).toMatchObject({ print_url: "/learn/summary/cs/intro/print" });
    expect((await handlers(learner).exportHandler(get(`kind=lesson&subject_id=abc`))).status).toBe(400);
    expect((await handlers(learner).exportHandler(get(`kind=x&subject_id=${SUBJECT}`))).status).toBe(400);
  });
});
