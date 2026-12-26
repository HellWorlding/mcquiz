import { describe, expect, it, vi } from "vitest";
import type { Question } from "../domain/types";
import { admin, fakeDeps, user } from "./fakes.test-util";
import { questionCountsByUnit } from "./units";
import { createSubject, getSubject, questionCountsBySubject, setSubjectExamOnly, setSubjectVisibility } from "./subjects";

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

describe("questionCountsBySubject (MCP list_subjects, 2026-12-26 성능 점검)", () => {
  const q = (id: string, subjectId: string, unitId: string | null, kind: Question["kind"] = "normal"): Question => ({
    id, subjectId, unitId, kind, setId: "set", lessonId: null, ord: 1, prompt: "p", choices: [], correctChoice: 1, explanation: null, hint: null, topic: null, difficulty: null,
    trapTypes: [], tags: [], points: null, needsReview: false, unitConfidence: null, sourceQuote: null, sourcePage: null, format: "markdown",
  });
  const seed = () => ({
    subjects: [
      { ...subject, id: "pub", name: "가상 공개 과목" },
      { ...subject, id: "res", name: "가상 제한 과목", visibility: "restricted" as const },
      { ...subject, id: "empty", name: "가상 빈 과목" },
    ],
    questions: [q("q1", "pub", "u1"), q("q2", "pub", "u2"), q("q3", "pub", null), q("q4", "pub", "u1", "check"), q("q5", "res", "u9")],
  });

  it("리포지토리를 한 번만 부르고, 과목마다 단원별 수를 더한 값과 같다 (문항 없는 과목은 키 없음)", async () => {
    const f = fakeDeps(user, seed());
    const spy = vi.spyOn(f.deps.subjects, "questionCounts");
    const counts = await questionCountsBySubject(f.deps);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(counts).toEqual(new Map([["pub", 3], ["res", 1]]));
    for (const id of ["pub", "res", "empty"]) {
      const byUnit = [...(await questionCountsByUnit(f.deps, id)).values()].reduce((a, b) => a + b, 0);
      expect(counts.get(id) ?? 0).toBe(byUnit);
    }
  });

  it("게스트(service role 로 읽음)는 공개 과목 수만 남긴다", async () => {
    const f = fakeDeps(null, seed());
    expect(await questionCountsBySubject(f.deps)).toEqual(new Map([["pub", 3]]));
  });
});
