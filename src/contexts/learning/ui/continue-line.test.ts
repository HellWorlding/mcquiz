import { describe, expect, it } from "vitest";
import type { ModeOverview } from "@/contexts/catalog";
import { continueLine, continueSubjects, recentSubjects, withLessonActivity, type ContinueSubject } from "./continue-line";

const subj = (id: string, label: string) => ({ id, name: `${label} 전체 이름`, shortName: label, label, visibility: "public", examOnly: false, contentCount: 3 });

const overview: ModeOverview = {
  roadmap: [{ id: "c1", name: "갈래 하나", subjects: [subj("a", "가나다"), subj("r", "로드맵만")] }],
  summary: [],
  practice: [{ id: "c1", name: "갈래 하나", subjects: [subj("a", "가나다"), subj("b", "라마바")] }],
  exam: [{ id: null, name: null, subjects: [subj("b", "라마바"), subj("c", "사아자")] }],
};

const both: ContinueSubject = { id: "b", label: "라마바", inPractice: true, inExam: true, inRoadmap: false };

describe("continueSubjects", () => {
  it("문제 풀기·모의고사에 보이는 과목을 모드 표시와 함께 모은다", () => {
    const m = continueSubjects(overview);
    // 키워드가 빈 과목·대분류는 id 칸 (주소 2/4). 모드마다 대분류가 달라도 처음 본 대분류로 한 번 정한다
    expect(m.get("a")).toEqual({ id: "a", label: "가나다", inPractice: true, inExam: false, inRoadmap: true, address: { category: "c1", subject: "a" } });
    expect(m.get("b")).toEqual({ ...both, address: { category: "c1", subject: "b" } });
    expect(m.get("c")).toEqual({ id: "c", label: "사아자", inPractice: false, inExam: true, inRoadmap: false, address: { category: "etc", subject: "c" } });
  });
});

describe("continueLine 키워드 주소", () => {
  it("과목 주소가 있으면 키워드 주소, 레슨은 <과목>/lesson/<레슨 id> (레슨 화면이 지금 주소로 넘긴다)", () => {
    const address = { category: "cs", subject: "database-internals" };
    const lastAt = "2026-12-10T10:00:00Z";
    expect(continueLine({ subject: { ...both, address }, lastAt, sitting: null })?.href).toBe("/learn/practice/cs/database-internals");
    const roadmap: ContinueSubject = { id: "r", label: "로드맵", inPractice: false, inExam: false, inRoadmap: true, address };
    expect(continueLine({ subject: roadmap, lastAt, sitting: null, lesson: { lessonId: "L1", updatedAt: lastAt } })?.href).toBe("/learn/roadmap/cs/database-internals/lesson/L1");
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
    const l = continueLine({ subject: { id: "a", label: "가나다", inPractice: true, inExam: false, inRoadmap: false }, lastAt, sitting: null });
    expect(l).toEqual({ subjectId: "a", mode: "practice", label: "가나다", href: "/learn/practice/a" });
  });

  it("끝낸 퀴즈뿐이면 문제 풀기 과목 화면으로", () => {
    expect(continueLine({ subject: both, lastAt, sitting: null })?.href).toBe("/learn/practice/b");
  });

  it("마지막 활동이 응시면 모의고사, 진행 중 응시는 그 응시로", () => {
    const l = continueLine({ subject: both, lastAt, sitting: { id: "e1", startedAt: lastAt, submittedAt: null } });
    expect(l).toEqual({ subjectId: "b", mode: "exam", label: "라마바", href: "/learn/exam/b" });
  });

  it("진행 중 응시가 있으면 그 뒤에 문항을 풀었어도 모의고사로 그 응시에 잇는다", () => {
    const l = continueLine({ subject: both, lastAt, sitting: { id: "e1", startedAt: "2026-12-10T09:30:00Z", submittedAt: null } });
    expect(l).toEqual({ subjectId: "b", mode: "exam", label: "라마바", href: "/learn/exam/b" });
  });

  it("제출한 응시가 마지막이면 모의고사 과목 화면으로", () => {
    const l = continueLine({ subject: both, lastAt, sitting: { id: "e1", startedAt: "2026-12-10T09:00:00Z", submittedAt: "2026-12-10T09:59:58Z" } });
    expect(l?.href).toBe("/learn/exam/b");
  });

  it("응시 뒤에 문항을 풀었으면 문제 풀기", () => {
    const l = continueLine({ subject: both, lastAt, sitting: { id: "e1", startedAt: "2026-12-09T09:00:00Z", submittedAt: "2026-12-09T10:00:00Z" } });
    expect(l?.mode).toBe("practice");
  });

  it("모의고사에만 보이는 과목은 기록과 상관없이 모의고사", () => {
    const l = continueLine({ subject: { id: "c", label: "사아자", inPractice: false, inExam: true, inRoadmap: false }, lastAt, sitting: null });
    expect(l).toEqual({ subjectId: "c", mode: "exam", label: "사아자", href: "/learn/exam/c" });
  });

  it("어느 모드에도 안 보이면 줄을 만들지 않는다", () => {
    expect(continueLine({ subject: { id: "x", label: "x", inPractice: false, inExam: false, inRoadmap: false }, lastAt, sitting: null })).toBeNull();
  });
});

describe("레슨 이어서 (로드맵)", () => {
  const road: ContinueSubject = { id: "a", label: "가나다", inPractice: true, inExam: false, inRoadmap: true };
  const lastAt = "2026-12-10T10:00:00Z";

  it("마지막으로 한 것이 레슨이면 로드맵 - 짧은 이름 줄이 그 레슨으로 잇는다", () => {
    const l = continueLine({ subject: road, lastAt, sitting: null, lesson: { lessonId: "L1", updatedAt: "2026-12-10T10:00:03Z" } });
    expect(l).toEqual({ subjectId: "a", mode: "roadmap", label: "가나다", href: "/learn/roadmap/a/lesson/L1" });
  });

  it("레슨을 읽은 뒤에 문제를 풀었으면 문제 풀기가 이긴다", () => {
    const l = continueLine({ subject: road, lastAt, sitting: null, lesson: { lessonId: "L1", updatedAt: "2026-12-09T10:00:00Z" } });
    expect(l?.mode).toBe("practice");
  });

  it("진행 중 응시는 레슨보다 먼저", () => {
    const l = continueLine({ subject: { ...road, inExam: true }, lastAt, sitting: { id: "e1", startedAt: lastAt, submittedAt: null }, lesson: { lessonId: "L1", updatedAt: lastAt } });
    expect(l?.href).toBe("/learn/exam/a");
  });

  it("로드맵에만 보이는 과목은 레슨 기록이 없으면 지도로", () => {
    const only: ContinueSubject = { id: "r", label: "로드맵만", inPractice: false, inExam: false, inRoadmap: true };
    expect(continueLine({ subject: only, lastAt, sitting: null })).toEqual({ subjectId: "r", mode: "roadmap", label: "로드맵만", href: "/learn/roadmap/r" });
  });

  it("과목 활동에 합치기: 더 늦으면 올리고, 풀이 없는 과목은 새로 넣고, 레슨 없으면 그대로", () => {
    const acts = [{ subjectId: "a", weakCount: 0, attemptCount: 1, lastAt: "2026-12-01T00:00:00Z" }];
    expect(withLessonActivity(acts, null)).toBe(acts);
    expect(withLessonActivity(acts, { subjectId: "a", updatedAt: "2026-12-02T00:00:00Z" })[0].lastAt).toBe("2026-12-02T00:00:00Z");
    expect(withLessonActivity(acts, { subjectId: "a", updatedAt: "2026-11-01T00:00:00Z" })[0].lastAt).toBe("2026-12-01T00:00:00Z");
    const added = withLessonActivity(acts, { subjectId: "z", updatedAt: "2026-12-03T00:00:00Z" });
    expect(added.map((x) => x.subjectId)).toEqual(["a", "z"]);
  });
});

describe("이어서 줄은 문제·응시 화면으로 바로 가지 않는다 (2026-12-26 결정)", () => {
  it("어떤 경우에도 /quiz·/exam/<응시> 주소가 아니다", () => {
    const subject = { id: "a", label: "가", inPractice: true, inExam: true, inRoadmap: false };
    const hrefs = [
      continueLine({ subject, lastAt: "2026-12-10T10:00:00Z", sitting: { id: "e1", startedAt: "2026-12-10T09:30:00Z", submittedAt: null } })?.href,
      continueLine({ subject, lastAt: "2026-12-10T10:00:00Z", sitting: null })?.href,
    ];
    for (const h of hrefs) expect(h).toMatch(/^\/learn\//);
  });
});
