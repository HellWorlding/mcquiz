import { describe, expect, it } from "vitest";
import type { ModeCategory, ModeStep } from "@/contexts/catalog";
import { modeStepTarget, movedTo, oldTailOf, queryOf, requestPath, withUnits } from "./decide";

const SID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const UID = "1B4E28BA-2FA1-41D2-883F-0016D3CCA427";

describe("옛 uuid 주소의 꼬리", () => {
  it("과목 화면·인쇄·레슨·요약 강", () => {
    expect(oldTailOf("practice", SID, [], {})).toEqual({ kind: "subject" });
    expect(oldTailOf("practice", SID, ["print"], {})).toEqual({ kind: "print" });
    expect(oldTailOf("roadmap", SID, ["lesson", "L1"], {})).toEqual({ kind: "lesson", id: "L1" });
    expect(oldTailOf("summary", SID, ["unit", UID], {})).toEqual({ kind: "unit", id: UID.toLowerCase(), drop: [] });
    // 요약의 옛 ?unit= 은 강 화면으로, 그 쿼리는 넘길 때 뺀다
    expect(oldTailOf("summary", SID, [], { unit: UID })).toEqual({ kind: "unit", id: UID.toLowerCase(), drop: ["unit"] });
    expect(oldTailOf("practice", SID, [], { unit: UID })).toEqual({ kind: "subject" });
  });

  it("옛 모양이 아니면 null (새 주소로 다룬다): 첫 칸이 uuid 가 아님, 둘째 칸이 보통 과목 칸", () => {
    expect(oldTailOf("practice", "cs", [], {})).toBeNull();
    expect(oldTailOf("practice", SID, ["database-internals"], {})).toBeNull();
  });

  it("옛 모양이지만 넘길 곳이 없으면 missing", () => {
    expect(oldTailOf("practice", SID, ["lesson", "L1"], {})).toEqual({ kind: "missing" });
    expect(oldTailOf("roadmap", SID, ["lesson"], {})).toEqual({ kind: "missing" });
    expect(oldTailOf("roadmap", SID, ["print", "x"], {})).toEqual({ kind: "missing" });
    expect(oldTailOf("summary", SID, ["unit", UID, "x"], {})).toEqual({ kind: "missing" });
  });
});

describe("넘김 도우미", () => {
  it("쿼리는 그대로(빼는 것만 빼고), 요청 주소는 칸을 다시 붙인다", () => {
    expect(queryOf({ units: "a,b", mode: "answers", x: undefined })).toBe("?units=a%2Cb&mode=answers");
    expect(queryOf({ cat: "none", edit: "hide" }, ["cat"])).toBe("?edit=hide");
    expect(queryOf({ tag: ["a", "b"] })).toBe("?tag=a&tag=b");
    expect(queryOf({})).toBe("");
    expect(requestPath("roadmap", ["cs", "db", "lesson", "l1"], "?track=t")).toBe("/learn/roadmap/cs/db/lesson/l1?track=t");
  });

  it("지금 주소와 같으면 넘기지 않는다(고리), 단원 칸이 비면 넘기지 않는다", () => {
    expect(movedTo("/learn/practice/cs/db", "/learn/practice/cs/db")).toBeNull();
    expect(movedTo("/learn/practice/cs/db", `/learn/practice/${SID}`)).toBe("/learn/practice/cs/db");
    expect(withUnits([])).toBeNull();
    expect(withUnits(["ch01"])).toEqual(["ch01"]);
  });
});

describe("모드 목록 넘김 판단", () => {
  const cs: ModeCategory = { id: "c1", name: "CS", slug: "cs", subjects: [] };
  const subjects = (category: ModeCategory, skippedCategories = false): ModeStep => ({ kind: "subjects", category, skippedCategories });
  const base = { editing: false, sp: {} };

  it("/learn/<모드>: 대분류가 하나뿐이어도 넘기지 않는다 (사람마다 달라 영구 넘김이 되면 안 된다)", () => {
    expect(modeStepTarget("practice", base, subjects(cs, true))).toBeNull();
    expect(modeStepTarget("practice", { ...base, editing: true, sp: { edit: "hide" } }, subjects(cs, true))).toBeNull();
  });

  it("지금 대분류 칸이면 그 자리, id·옛 ?cat= 이면 지금 칸으로 308 (쿼리 유지, cat 은 뺀다)", () => {
    expect(modeStepTarget("practice", { ...base, segment: "cs" }, subjects(cs))).toBeNull();
    expect(modeStepTarget("practice", { ...base, segment: "c1", sp: { edit: "hide" } }, subjects(cs))).toEqual({ to: "/learn/practice/cs?edit=hide", permanent: true });
    expect(modeStepTarget("practice", { ...base, legacy: "c1", sp: { cat: "c1" } }, subjects(cs))).toEqual({ to: "/learn/practice/cs", permanent: true });
    const etc: ModeCategory = { id: null, name: null, subjects: [] };
    expect(modeStepTarget("exam", { ...base, legacy: "none", sp: { cat: "none" } }, subjects(etc))).toEqual({ to: "/learn/exam/etc", permanent: true });
    expect(modeStepTarget("exam", { ...base, segment: "none" }, subjects(etc))).toEqual({ to: "/learn/exam/etc", permanent: true });
  });

  it("과목이 하나면 과목 화면으로 307, 없는 대분류는 missing (숨기기 모드면 대분류 목록으로 307)", () => {
    const one: ModeStep = { kind: "subject", subjectId: "s1", address: { category: "cs", subject: "db" } };
    expect(modeStepTarget("practice", { ...base, segment: "cs", sp: { x: "1" } }, one)).toEqual({ to: "/learn/practice/cs/db?x=1", permanent: false });
    expect(modeStepTarget("practice", { ...base, segment: "ai" }, { kind: "missing" })).toBe("missing");
    expect(modeStepTarget("practice", { ...base, segment: "ai", editing: true }, { kind: "missing" })).toEqual({ to: "/learn/practice?edit=hide", permanent: false });
    expect(modeStepTarget("practice", base, { kind: "categories", categories: [cs] })).toBeNull();
  });
});
