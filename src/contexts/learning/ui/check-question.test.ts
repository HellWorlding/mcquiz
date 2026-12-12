import { describe, expect, it } from "vitest";
import { parseQuizParams } from "../domain/quiz";
import { resolveQuizIds } from "../application/quiz";
import { fakeDeps, makeQuestion, stat, user } from "../application/fakes.test-util";
import { checkAttemptedCount, checkIdsOf, checkParamOn, checkQuery, exportableIds, showCheckBadge, withCheckScope } from "./check-question";

const parse = (p: Parameters<typeof parseQuizParams>[0] & { check?: string }) => withCheckScope(parseQuizParams(p, 7), p.check);

describe("개념 확인 포함 거름망 (주소 check=1)", () => {
  it("기본은 끔: 값이 없거나 1 이 아니면 범위에 includeCheck 를 싣지 않는다", () => {
    expect(checkParamOn(undefined)).toBe(false);
    expect(checkParamOn("0")).toBe(false);
    expect(checkParamOn(["1"])).toBe(false);
    expect(parse({ subject: "s", units: "u1" }).scope).toEqual({ kind: "units", subjectId: "s", unitIds: ["u1"] });
    expect(parse({ subject: "s", units: "u1", check: "0" }).scope).not.toHaveProperty("includeCheck");
  });
  it("켜면 단원·과목·묶음 범위에 includeCheck", () => {
    expect(parse({ subject: "s", units: "u1", check: "1" }).scope).toEqual({ kind: "units", subjectId: "s", unitIds: ["u1"], includeCheck: true });
    expect(parse({ subject: "s", order: "random", check: "1" }).scope).toEqual({ kind: "subject", subjectId: "s", includeCheck: true });
    expect(parse({ collection: "c", check: "1" }).scope).toEqual({ kind: "collection", collectionId: "c", includeCheck: true });
  });
  it("세트·ids·이어서 풀기는 바꾸지 않는다", () => {
    expect(parse({ set: "x", check: "1" }).scope).toEqual({ kind: "set", setId: "x" });
    expect(parse({ ids: "a,b", check: "1" }).scope).toEqual({ kind: "ids", ids: ["a", "b"] });
    expect(parse({ session: "ses", check: "1" }).scope).toBeNull();
  });
  it("시작 화면 주소: 끄면 옛 주소 그대로, 켜면 &check=1", () => {
    expect(checkQuery(false)).toBe("");
    expect(checkQuery(true)).toBe("&check=1");
  });
});

describe("거름망 → 퀴즈 조립", () => {
  const qs = [makeQuestion("n1", { unit_id: "u1" }), makeQuestion("n2", { unit_id: "u1" }), makeQuestion("k1", { unit_id: "u1" })];
  const run = async (check?: string) => {
    const p = parse({ subject: "S", units: "u1", count: "all", order: "seq", check });
    const { deps } = fakeDeps(user, { questions: qs, checkIds: ["k1"] });
    const r = await resolveQuizIds(deps, { scope: p.scope!, filter: p.filter, order: p.order, count: p.count });
    return r.ok ? r.data.ids : r.error;
  };
  it("기본은 개념 확인 문항이 빠진다", async () => {
    expect(await run()).toEqual(["n1", "n2"]);
  });
  it("거름망을 켜면 들어온다", async () => {
    expect(await run("1")).toEqual(["n1", "n2", "k1"]);
  });
});

describe("배지·통계·내보내기", () => {
  const rows = [stat("n1", { attemptCount: 2 }), stat("k1", { kind: "check", attemptCount: 1 }), stat("k2", { kind: "check", attemptCount: 0, saved: true })];
  it("집계 행에서 개념 확인 문항 id 를 고른다", () => {
    expect(checkIdsOf(rows)).toEqual(["k1", "k2"]);
  });
  it("배지는 개념 확인 문항에만 단다", () => {
    const ids = new Set(checkIdsOf(rows));
    expect(showCheckBadge("k1", ids)).toBe(true);
    expect(showCheckBadge("n1", ids)).toBe(false);
  });
  it("통계에 든 개념 확인 문항 수는 답을 고른 것만 센다", () => {
    expect(checkAttemptedCount(rows)).toBe(1);
  });
  it("내보내기는 기본 제외, 켜면 포함 (순서 유지)", () => {
    const ids = new Set(["k1"]);
    expect(exportableIds(["n1", "k1", "n2"], ids, false)).toEqual(["n1", "n2"]);
    expect(exportableIds(["n1", "k1", "n2"], ids, true)).toEqual(["n1", "k1", "n2"]);
  });
});
