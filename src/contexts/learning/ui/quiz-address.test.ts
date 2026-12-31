import { describe, expect, it } from "vitest";
import { parseQuizParams } from "../domain/quiz";
import { isBadQuizSessionPath, isSessionId, oldQuizSessionTarget, quizSessionHref, remainingRoundHref, sessionIdOfAddress } from "./quiz-address";

const ID = "0b4f2a3c-1d2e-4f50-8a6b-7c8d9e0f1a2b";

describe("풀이 세션 주소", () => {
  it("세션 주소는 /quiz/<uuid>", () => {
    expect(quizSessionHref(ID)).toBe(`/quiz/${ID}`);
  });

  it("uuid 모양만 세션 id 로 본다", () => {
    expect(isSessionId(ID)).toBe(true);
    expect(isSessionId(ID.toUpperCase())).toBe(true);
    expect(isSessionId("abc")).toBe(false);
    expect(isSessionId(`${ID}x`)).toBe(false);
    expect(isSessionId(null)).toBe(false);
  });

  it("경로·옛 쿼리에서 세션 id 를 읽는다", () => {
    expect(sessionIdOfAddress(`/quiz/${ID}`, new URLSearchParams())).toBe(ID);
    expect(sessionIdOfAddress(`/quiz/${ID}/`, null)).toBe(ID);
    expect(sessionIdOfAddress("/quiz/not-a-uuid", null)).toBeNull();
    expect(sessionIdOfAddress("/quiz", new URLSearchParams(`session=${ID}`))).toBe(ID);
    expect(sessionIdOfAddress("/quiz", new URLSearchParams("subject=x"))).toBeNull();
    expect(sessionIdOfAddress("/saved", new URLSearchParams(`session=${ID}`))).toBeNull();
    expect(sessionIdOfAddress(null, null)).toBeNull();
  });

  it("옛 ?session= 주소는 새 주소로, 다른 쿼리는 유지", () => {
    expect(oldQuizSessionTarget("/quiz", new URLSearchParams(`session=${ID}`))).toBe(`/quiz/${ID}`);
    expect(oldQuizSessionTarget("/quiz", new URLSearchParams(`session=${ID}&lang=en&x=1`))).toBe(`/quiz/${ID}?lang=en&x=1`);
  });

  it("옛 모양이 아니면 넘기지 않는다", () => {
    expect(oldQuizSessionTarget("/quiz", new URLSearchParams("ids=a,b"))).toBeNull();
    expect(oldQuizSessionTarget("/quiz", new URLSearchParams("session=bad"))).toBeNull();
    expect(oldQuizSessionTarget(`/quiz/${ID}`, new URLSearchParams(`session=${ID}`))).toBeNull();
    expect(oldQuizSessionTarget("/quizzes", new URLSearchParams(`session=${ID}`))).toBeNull();
  });

  it("uuid 가 아닌 세션 주소는 404 대상", () => {
    expect(isBadQuizSessionPath("/quiz/not-a-session")).toBe(true);
    expect(isBadQuizSessionPath(`/quiz/${ID}/x`)).toBe(true);
    expect(isBadQuizSessionPath(`/quiz/${ID}`)).toBe(false);
    expect(isBadQuizSessionPath("/quiz")).toBe(false);
    expect(isBadQuizSessionPath("/quizzes/x")).toBe(false);
  });
});

describe("남은 문항 풀기 주소", () => {
  it("단원 + under=rounds+1 + 전부·순서대로, 문항 id·개념 확인 없음", () => {
    const href = remainingRoundHref("S", "U", 1);
    const [path, qs] = href.split("?");
    expect(path).toBe("/quiz");
    const q = Object.fromEntries(new URLSearchParams(qs));
    expect(q).toEqual({ subject: "S", units: "U", count: "all", order: "seq", under: "2" });
    const parsed = parseQuizParams(q, 1);
    expect(parsed).toMatchObject({ scope: { kind: "units", subjectId: "S", unitIds: ["U"] }, filter: "all", under: 2, count: "all" });
  });

  it("첫 회독 미완(0회독)이면 under=1 = 한 번도 안 푼 문항", () => {
    expect(remainingRoundHref("S", "U", 0)).toContain("under=1");
  });
});
