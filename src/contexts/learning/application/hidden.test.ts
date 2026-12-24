import { describe, expect, it } from "vitest";
import { fakeDeps, makeQuestion, user } from "./fakes.test-util";
import { hiddenSets, hiddenUnitIdsFor, hideItem, listHidden, unhideItem } from "./hidden";
import { resolveQuizIds } from "./quiz";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const unit = (id: string, parent: string | null, sort: number) => ({ id, parent_id: parent, no: sort + 1, title: id, sort, priority: null });

describe("개인 숨기기 use case (D-053)", () => {
  it("숨기고 다시 보이게 한다 · 같은 항목을 또 숨겨도 하나", async () => {
    const { deps, st } = fakeDeps(user);
    expect(await hideItem(deps, { kind: "unit", targetId: U1 })).toEqual({ ok: true, data: undefined });
    expect(await hideItem(deps, { kind: "unit", targetId: U1 })).toEqual({ ok: true, data: undefined });
    await hideItem(deps, { kind: "subject", targetId: S1 });
    expect(st.hidden).toHaveLength(2);
    expect(await hiddenSets(deps)).toEqual({ categoryIds: [], subjectIds: [S1], unitIds: [U1] });
    await unhideItem(deps, { kind: "unit", targetId: U1 });
    expect(await hiddenSets(deps)).toEqual({ categoryIds: [], subjectIds: [S1], unitIds: [] });
    expect(await unhideItem(deps, { kind: "unit", targetId: U2 })).toEqual({ ok: true, data: undefined }); // 없는 것도 성공
  });
  it("남의 숨김은 보이지 않는다", async () => {
    const { deps, st } = fakeDeps(user);
    st.hidden.push({ userId: "someone-else", kind: "unit", targetId: U1, createdAt: "2026-01-01T00:00:00Z" });
    const r = await listHidden(deps);
    expect(r).toEqual({ ok: true, data: [] });
  });
  it("게스트: 목록은 비고, 숨기기는 로그인 필요", async () => {
    const { deps } = fakeDeps(null);
    expect(await listHidden(deps)).toEqual({ ok: true, data: [] });
    expect((await hideItem(deps, { kind: "unit", targetId: U1 })).ok).toBe(false);
  });
  it("잘못된 종류·id 는 거부", async () => {
    const { deps, st } = fakeDeps(user);
    expect((await hideItem(deps, { kind: "question" as never, targetId: U1 })).ok).toBe(false);
    expect((await hideItem(deps, { kind: "unit", targetId: "x" })).ok).toBe(false);
    expect(st.hidden).toHaveLength(0);
  });
  it("숨긴 단원 id 는 하위까지 번진다", async () => {
    const { deps } = fakeDeps(user, { units: [unit(U1, null, 0), unit("child", U1, 1), unit(U2, null, 2)] });
    await hideItem(deps, { kind: "unit", targetId: U1 });
    expect((await hiddenUnitIdsFor(deps, "S")).sort()).toEqual(["child", U1].sort());
  });
});

describe("숨긴 단원은 과목 전체·단원 풀기 조립에서 빠진다", () => {
  const qs = [makeQuestion("a1", { unit_id: U1 }), makeQuestion("a2", { unit_id: "child" }), makeQuestion("b1", { unit_id: U2 }), makeQuestion("n1", { unit_id: null }), makeQuestion("c1", { unit_id: U1 })];
  const units = [unit(U1, null, 0), unit("child", U1, 1), unit(U2, null, 2)];
  const base = { order: { kind: "seq", offset: 0 }, count: "all" } as const;
  it("과목 전체: 숨긴 단원(하위 포함)의 문항을 뺀다, 단원 없는 문항은 남는다", async () => {
    const { deps } = fakeDeps(user, { questions: qs, units, hidden: [{ userId: user.id, kind: "unit", targetId: U1, createdAt: "" }] });
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "subject", subjectId: "S" }, filter: "all" });
    expect(r).toEqual({ ok: true, data: { ids: ["b1", "n1"], total: 2 } });
  });
  it("단원 풀기: 고른 단원의 하위가 숨겨졌으면 그 하위는 뺀다", async () => {
    const { deps } = fakeDeps(user, { questions: qs, units, hidden: [{ userId: user.id, kind: "unit", targetId: "child", createdAt: "" }] });
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "units", subjectId: "S", unitIds: [U1, "child"] }, filter: "all" });
    expect(r).toEqual({ ok: true, data: { ids: ["a1", "c1"], total: 2 } });
  });
  it("저장함 기록 필터(틀린 문제 다시 풀기)는 숨김과 무관", async () => {
    const stats = [{ ...(await import("./fakes.test-util")).stat("a1", { attemptCount: 1, wrongCount: 1, wrongAfter: true, unitId: U1 }) }];
    const { deps } = fakeDeps(user, { questions: qs, units, stats, hidden: [{ userId: user.id, kind: "unit", targetId: U1, createdAt: "" }] });
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "subject", subjectId: "S" }, filter: "wrong" });
    expect(r.ok && r.data.ids).toEqual(["a1"]);
  });
  it("남의 숨김은 내 조립에 영향이 없다", async () => {
    const { deps } = fakeDeps(user, { questions: qs, units, hidden: [{ userId: "other", kind: "unit", targetId: U1, createdAt: "" }] });
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "subject", subjectId: "S" }, filter: "all" });
    expect(r.ok && r.data.total).toBe(5);
  });
});
