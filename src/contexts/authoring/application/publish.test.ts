import { describe, expect, it } from "vitest";
import { approvePublish, previewPublish, listPendingPublish, rejectPublish, requestPublish, withdrawPublish } from "./publish";
import { admin, fakePublish, owner } from "./fakes.test-util";
import type { PublishQuestion } from "./ports";

const q = (prompt: string, extra: Partial<PublishQuestion> = {}): PublishQuestion => ({
  prompt, choices: [{ text: "가" }, { text: "나" }, { text: "다" }, { text: "라" }], correct: [1], tags: [], ...extra,
});
const sets = {
  s1: { owner: owner.id, title: "내 변형 세트", questions: [q("질문 1"), q("질문 2")] },
  s2: { owner: owner.id, title: "지문 세트", questions: [q("> **[지문 A]**\n>\n> 글\n\n물음", { tags: ["지문A"] })] },
  s3: { owner: owner.id, title: "인용 세트", questions: [q("질문 3", { sourceQuote: "원문 그대로" })] },
  s4: { owner: owner.id, title: "같은 문항 세트", questions: [q("질문 1"), q("질문 9")] },
};
const target = { subjectId: "pub-1", unitPath: ["1장", "1절"], title: "공개 세트" };
/** 관리자가 미리보기에서 본 해시를 붙여 승인한다 */
async function approveSeen(f: ReturnType<typeof fakePublish>, requestId: string, extra: Record<string, unknown> = {}) {
  const p = await previewPublish(f.as(admin), { requestId });
  return approvePublish(f.as(admin), { requestId, ...target, contentHash: p.ok ? p.data.contentHash : "", ...extra } as never);
}

describe("requestPublish", () => {
  it("대기 요청을 만들고 알림을 한 번 보낸다 (본문 없음)", async () => {
    const f = fakePublish({ sets });
    const r = await requestPublish(f.deps, { setId: "s1" });
    expect(r.ok && r.data.status).toBe("pending");
    expect(f.notified).toHaveLength(1);
    expect(f.notified[0].title).toBe("내 변형 세트");
    expect(JSON.stringify(f.notified[0])).not.toContain("질문 1");
  });
  it("지문형 세트는 거부 (UG5)", async () => {
    const f = fakePublish({ sets });
    const r = await requestPublish(f.deps, { setId: "s2" });
    expect(!r.ok && r.error).toMatch(/지문형/);
    expect(f.requests.size).toBe(0);
    expect(f.notified).toHaveLength(0);
  });
  it("원문 인용 세트는 거부 (UG5)", async () => {
    const f = fakePublish({ sets });
    const r = await requestPublish(f.deps, { setId: "s3" });
    expect(!r.ok && r.error).toMatch(/원문 인용/);
  });
  it("남의 세트·로그인 없음은 거부", async () => {
    const f = fakePublish({ sets });
    expect((await requestPublish(f.as({ ...owner, id: "other" }), { setId: "s1" })).ok).toBe(false);
    expect((await requestPublish(f.as(null), { setId: "s1" })).ok).toBe(false);
  });
  it("알림이 실패해도 요청은 성공", async () => {
    const f = fakePublish({ sets, notifyFails: true });
    const r = await requestPublish(f.deps, { setId: "s1" });
    expect(r.ok).toBe(true);
    expect(f.requests.size).toBe(1);
  });
  it("같은 세트 중복 요청·대기 5건 초과는 거부", async () => {
    const f = fakePublish({ sets });
    await requestPublish(f.deps, { setId: "s1" });
    expect((await requestPublish(f.deps, { setId: "s1" }))).toMatchObject({ ok: false, error: expect.stringMatching(/이미 공개 요청/) });
    const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`m${i}`, { owner: owner.id, title: `t${i}`, questions: [q(`p${i}`)] }]));
    const g = fakePublish({ sets: many });
    for (let i = 0; i < 5; i++) expect((await requestPublish(g.deps, { setId: `m${i}` })).ok).toBe(true);
    expect((await requestPublish(g.deps, { setId: "m5" }))).toMatchObject({ ok: false, error: expect.stringMatching(/5건/) });
  });
});

describe("approvePublish", () => {
  it("관리자 세션이 apply_import 포트로 새 문항을 넣는다 (sourceFilename 없음, UG4)", async () => {
    const f = fakePublish({ sets });
    const req = await requestPublish(f.deps, { setId: "s1" });
    if (!req.ok) throw new Error("x");
    const r = await approveSeen(f, req.data.id);
    expect(r).toEqual({ ok: true, data: { publishedSetId: "pub-1", inserted: 2, held: 0 } });
    expect(f.imports[0]).toMatchObject({ subjectId: "pub-1", unitPath: ["1장", "1절"], title: "공개 세트", sourceFilename: null });
    expect(f.approveCalls).toHaveLength(1);
    expect(f.requests.get(req.data.id)).toMatchObject({ status: "approved", reviewedBy: admin.id, publishedSetId: "pub-1" });
  });
  it("비관리자는 승인 거부, 가져오기도 없음", async () => {
    const f = fakePublish({ sets });
    const req = await requestPublish(f.deps, { setId: "s1" });
    if (!req.ok) throw new Error("x");
    const r = await approvePublish(f.deps, { requestId: req.data.id, ...target, contentHash: "h" });
    expect(!r.ok && r.error).toMatch(/관리자/);
    expect(f.imports).toHaveLength(0);
    expect(f.requests.get(req.data.id)?.status).toBe("pending");
  });
  it("재승인(같은 질문문)은 덮어쓰지 않고 보류 (UG6)", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    const b = await requestPublish(f.deps, { setId: "s4" });
    if (!a.ok || !b.ok) throw new Error("x");
    await approveSeen(f, a.data.id);
    const r = await approveSeen(f, b.data.id);
    expect(r).toMatchObject({ ok: true, data: { inserted: 1, held: 1 } });
    expect(f.imports[1].questions.map((x) => x.prompt)).toEqual(["질문 9"]);
  });
  it("공백·대소문자만 다른 질문문도 보류 (정규화 비교)", async () => {
    const f = fakePublish({ sets, existing: { "pub-1": ["질문   1"] } });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    const r = await approveSeen(f, a.data.id);
    expect(r).toMatchObject({ ok: true, data: { inserted: 1, held: 1 } });
  });
  it("모든 문항이 중복이면 승인하지 않고 대기로 남긴다", async () => {
    const f = fakePublish({ sets, existing: { "pub-1": ["질문 1", "질문 2"] } });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    const r = await approveSeen(f, a.data.id);
    expect(!r.ok && r.error).toMatch(/보류/);
    expect(f.imports).toHaveLength(0);
    expect(f.requests.get(a.data.id)?.status).toBe("pending");
  });
  it("개인·모의고사 전용 과목은 거부하고 아무것도 바뀌지 않는다", async () => {
    const f = fakePublish({ sets, subjects: { p1: "personal", e1: "exam_only" } });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    expect((await approveSeen(f, a.data.id, { subjectId: "e1" }))).toMatchObject({ ok: false, error: expect.stringMatching(/모의고사/) });
    expect((await approveSeen(f, a.data.id, { subjectId: "p1" })).ok).toBe(false);
    expect(f.imports).toHaveLength(0);
    expect(f.requests.get(a.data.id)?.status).toBe("pending");
  });
  it("중간 실패(승인 함수 오류)면 문항 0개·요청 대기 유지, 재시도 가능", async () => {
    const f = fakePublish({ sets, approveFails: "boom" });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    expect((await approveSeen(f, a.data.id)).ok).toBe(false);
    expect(f.imports).toHaveLength(0);
    expect(f.requests.get(a.data.id)?.status).toBe("pending");
  });
  it("같은 요청을 두 번 승인하면 두 번째는 already_reviewed (한 번만 공개)", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    const seen = await previewPublish(f.as(admin), { requestId: a.data.id });
    if (!seen.ok) throw new Error("x");
    const again = { requestId: a.data.id, ...target, contentHash: seen.data.contentHash };
    const [r1, r2] = [await approvePublish(f.as(admin), again), await approvePublish(f.as(admin), again)];
    expect(r1.ok).toBe(true);
    expect(!r2.ok && r2.error).toMatch(/이미 처리/);
    expect(f.imports).toHaveLength(1);
  });
  it("대기 중 문항이 지워지거나 추가되면 미리보기 해시와 달라 승인하지 않는다 (content_changed)", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s4" });
    if (!a.ok) throw new Error("x");
    const seen = await previewPublish(f.as(admin), { requestId: a.data.id });
    if (!seen.ok) throw new Error("x");
    const removed = sets.s4.questions.pop()!;
    const r1 = await approvePublish(f.as(admin), { requestId: a.data.id, ...target, contentHash: seen.data.contentHash });
    sets.s4.questions.push(removed, q("몰래 추가"));
    const r2 = await approvePublish(f.as(admin), { requestId: a.data.id, ...target, contentHash: seen.data.contentHash });
    sets.s4.questions.pop();
    expect(!r1.ok && r1.error).toMatch(/내용이 바뀌었/);
    expect(!r2.ok && r2.error).toMatch(/내용이 바뀌었/);
    expect(f.imports).toHaveLength(0);
    expect(f.requests.get(a.data.id)?.status).toBe("pending");
    // 해시를 지어내도 승인되지 않는다
    expect((await approvePublish(f.as(admin), { requestId: a.data.id, ...target, contentHash: "forged" })).ok).toBe(false);
    // 원래대로면 승인된다
    expect((await approveSeen(f, a.data.id)).ok).toBe(true);
  });
  it("승인 함수가 지문 태그·원문 인용을 재검사해 거부한 결과를 알린다", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    sets.s1.questions.push(q("태그만 지문", { tags: ["지문A"] }));
    const r = await approveSeen(f, a.data.id);
    sets.s1.questions.pop();
    expect(!r.ok && r.error).toMatch(/내용이 바뀌었|지문형/);
  });
  it("입력 형식 오류는 throw 없이 err", async () => {
    const f = fakePublish({ sets });
    const bad = (x: unknown) => approvePublish(f.as(admin), x as never);
    expect((await bad({ requestId: "r", subjectId: "s", unitPath: "1장", title: "t" })).ok).toBe(false);
    expect((await bad({ requestId: "r", subjectId: "s", unitPath: [1], title: "t" })).ok).toBe(false);
    expect((await bad({ requestId: "r", subjectId: "s", unitPath: ["a", "b", "c"], title: "t" })).ok).toBe(false);
    expect((await bad({ requestId: "r", subjectId: "s", unitPath: ["가".repeat(201)], title: "t" })).ok).toBe(false);
    expect((await bad({ requestId: 5, subjectId: "s", unitPath: ["a"], title: "t" })).ok).toBe(false);
    expect((await bad({ requestId: "r", subjectId: "s", unitPath: ["a"], title: 3 })).ok).toBe(false);
    expect((await bad(null)).ok).toBe(false);
    expect((await requestPublish(f.deps, null as never)).ok).toBe(false);
    expect((await rejectPublish(f.as(admin), { requestId: "r", reason: 1 } as never)).ok).toBe(false);
    expect(f.approveCalls).toHaveLength(0);
  });
  it("이미 처리된 요청·철회된 요청은 승인할 수 없다", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    await withdrawPublish(f.deps, { requestId: a.data.id });
    expect((await approveSeen(f, a.data.id)).ok).toBe(false);
    expect(f.imports).toHaveLength(0);
  });
  it("대상 과목·단원·이름이 없으면 거부", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    expect((await approveSeen(f, a.data.id, { unitPath: [] })).ok).toBe(false);
    expect((await approveSeen(f, a.data.id, { title: "  " })).ok).toBe(false);
  });
});

describe("rejectPublish·withdrawPublish·listPendingPublish", () => {
  it("반려는 사유가 필요하고 관리자만", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    expect((await rejectPublish(f.as(admin), { requestId: a.data.id, reason: " " })).ok).toBe(false);
    expect((await rejectPublish(f.deps, { requestId: a.data.id, reason: "부족" })).ok).toBe(false);
    expect((await rejectPublish(f.as(admin), { requestId: a.data.id, reason: "해설이 부족합니다" })).ok).toBe(true);
    expect(f.requests.get(a.data.id)).toMatchObject({ status: "rejected", reason: "해설이 부족합니다" });
    expect((await rejectPublish(f.as(admin), { requestId: a.data.id, reason: "또" })).ok).toBe(false);
  });
  it("소유자 철회는 본인 대기 요청만", async () => {
    const f = fakePublish({ sets });
    const a = await requestPublish(f.deps, { setId: "s1" });
    if (!a.ok) throw new Error("x");
    expect((await withdrawPublish(f.as({ ...owner, id: "other" }), { requestId: a.data.id })).ok).toBe(false);
    expect((await withdrawPublish(f.deps, { requestId: a.data.id })).ok).toBe(true);
    expect((await withdrawPublish(f.deps, { requestId: a.data.id })).ok).toBe(false);
  });
  it("대기 목록은 관리자만", async () => {
    const f = fakePublish({ sets });
    await requestPublish(f.deps, { setId: "s1" });
    expect((await listPendingPublish(f.deps)).ok).toBe(false);
    const l = await listPendingPublish(f.as(admin));
    expect(l.ok && l.data).toHaveLength(1);
  });
});
