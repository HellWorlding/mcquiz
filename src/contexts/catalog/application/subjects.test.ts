import { describe, expect, it } from "vitest";
import { admin, fakeDeps, user } from "./fakes.test-util";
import { createSubject, getSubject, setSubjectExamOnly, setSubjectVisibility } from "./subjects";

const subject = { id: "s", name: "모의고사", visibility: "public" as const, createdAt: "", examOnly: false };

describe("setSubjectExamOnly", () => {
  it("관리자는 켜고 끌 수 있고 getSubject 에 반영된다", async () => {
    const f = fakeDeps(admin, { subjects: [{ ...subject }] });
    expect(await setSubjectExamOnly(f.deps, { id: "s", on: true })).toEqual({ ok: true, data: undefined });
    expect((await getSubject(f.deps, "s"))?.examOnly).toBe(true);
    expect(await setSubjectExamOnly(f.deps, { id: "s", on: false })).toEqual({ ok: true, data: undefined });
    expect((await getSubject(f.deps, "s"))?.examOnly).toBe(false);
  });

  it("관리자가 아니면 거부, 비로그인은 로그인 요구 — 값은 그대로", async () => {
    const f = fakeDeps(user, { subjects: [{ ...subject }] });
    expect(await setSubjectExamOnly(f.deps, { id: "s", on: true })).toEqual({ ok: false, error: "관리자만 할 수 있습니다." });
    expect(await setSubjectExamOnly(fakeDeps(null, { subjects: [{ ...subject }] }).deps, { id: "s", on: true })).toEqual({ ok: false, error: "로그인이 필요합니다." });
    expect(f.subjects[0].examOnly).toBe(false);
  });
});

describe("개인 과목은 관리자 경로로 만들 수 없다", () => {
  it("createSubject·setSubjectVisibility 가 personal 을 거부한다", async () => {
    const f = fakeDeps(admin, { subjects: [{ ...subject }] });
    expect((await createSubject(f.deps, "새 과목", "personal")).ok).toBe(false);
    expect((await setSubjectVisibility(f.deps, "s", "personal")).ok).toBe(false);
    expect(f.subjects[0].visibility).toBe("public");
  });
});
