import { describe, expect, it } from "vitest";
import type { ModeOverview } from "@/contexts/catalog";
import { continueLine, continueSubjects, recentSubjects, type ContinueSubject } from "./continue-line";

const subj = (id: string, label: string) => ({ id, name: `${label} 전체 이름`, shortName: label, label, visibility: "public", examOnly: false, contentCount: 3 });

const overview: ModeOverview = {
  roadmap: [],
  summary: [],
  practice: [{ id: "c1", name: "갈래 하나", subjects: [subj("a", "가나다"), subj("b", "라마바")] }],
  exam: [{ id: null, name: null, subjects: [subj("b", "라마바"), subj("c", "사아자")] }],
};

const both: ContinueSubject = { id: "b", label: "라마바", inPractice: true, inExam: true };

describe("continueSubjects", () => {
  it("문제 풀기·모의고사에 보이는 과목을 모드 표시와 함께 모은다", () => {
    const m = continueSubjects(overview);
    expect(m.get("a")).toEqual({ id: "a", label: "가나다", inPractice: true, inExam: false });
    expect(m.get("b")).toEqual(both);
    expect(m.get("c")).toEqual({ id: "c", label: "사아자", inPractice: false, inExam: true });
  });
});

describe("recentSubjects", () => {
  it("최근 활동 순으로 limit 개, 시각이 없거나 모드에 안 보이는 과목은 뺀다", () => {
    const m = continueSubjects(overview);
    const list = recentSubjects(
      [
        { subjectId: "a", weakCount: 0, attemptCount: 1, lastAt: "2026-12-01T00:00:00Z" },
        { subjectId: "hidden", weakCount: 0, attemptCount: 1, lastAt: "2026-12-05T00:00:00Z" },
        { subjectId: "b", weakCount: 0, attemptCount: 1, lastAt: "2026-12-03T00:00:00Z" },
        { subjectId: "c", weakCount: 0, attemptCount: 0, lastAt: null },
      ],
      m,
      1,
    );
    expect(list.map((x) => x.subject.id)).toEqual(["b"]);
  });
});

describe("continueLine", () => {
  const lastAt = "2026-12-10T10:00:00Z";

  it("문제 풀기만 보이는 과목: 끝내지 않은 퀴즈가 있으면 그 퀴즈로", () => {
    const l = continueLine({ subject: { id: "a", label: "가나다", inPractice: true, inExam: false }, lastAt, session: { id: "s1", updatedAt: lastAt }, sitting: null });
    expect(l).toEqual({ subjectId: "a", mode: "practice", label: "가나다", href: "/quiz?session=s1" });
  });

  it("끝낸 퀴즈뿐이면 문제 풀기 과목 화면으로", () => {
    expect(continueLine({ subject: both, lastAt, session: null, sitting: null })?.href).toBe("/learn/practice/b");
  });

  it("마지막 활동이 응시면 모의고사, 진행 중 응시는 그 응시로", () => {
    const l = continueLine({ subject: both, lastAt, session: { id: "s1", updatedAt: "2026-12-09T00:00:00Z" }, sitting: { id: "e1", startedAt: lastAt, submittedAt: null } });
    expect(l).toEqual({ subjectId: "b", mode: "exam", label: "라마바", href: "/exam/e1" });
  });

  it("진행 중 응시가 있으면 그 뒤에 문항을 풀었어도 모의고사로 그 응시에 잇는다", () => {
    const l = continueLine({ subject: both, lastAt, session: { id: "s1", updatedAt: lastAt }, sitting: { id: "e1", startedAt: "2026-12-10T09:30:00Z", submittedAt: null } });
    expect(l).toEqual({ subjectId: "b", mode: "exam", label: "라마바", href: "/exam/e1" });
  });

  it("제출한 응시가 마지막이면 모의고사 과목 화면으로", () => {
    const l = continueLine({ subject: both, lastAt, session: null, sitting: { id: "e1", startedAt: "2026-12-10T09:00:00Z", submittedAt: "2026-12-10T09:59:58Z" } });
    expect(l?.href).toBe("/learn/exam/b");
  });

  it("응시 뒤에 문항을 풀었으면 문제 풀기", () => {
    const l = continueLine({ subject: both, lastAt, session: null, sitting: { id: "e1", startedAt: "2026-12-09T09:00:00Z", submittedAt: "2026-12-09T10:00:00Z" } });
    expect(l?.mode).toBe("practice");
  });

  it("모의고사에만 보이는 과목은 기록과 상관없이 모의고사", () => {
    const l = continueLine({ subject: { id: "c", label: "사아자", inPractice: false, inExam: true }, lastAt, session: null, sitting: null });
    expect(l).toEqual({ subjectId: "c", mode: "exam", label: "사아자", href: "/learn/exam/c" });
  });

  it("어느 모드에도 안 보이면 줄을 만들지 않는다", () => {
    expect(continueLine({ subject: { id: "x", label: "x", inPractice: false, inExam: false }, lastAt, session: null, sitting: null })).toBeNull();
  });
});
