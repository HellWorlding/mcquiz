import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { fakeDeps, learner } from "./fakes.test-util";
import { getGuestSummaryUnitPage, getSummaryUnitPage } from "./summaries";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [U1, U2, U3] = [id(1), id(2), id(3)];
const UNITS: SummaryUnitRef[] = [
  { id: U1, parentId: null, no: 1, title: "가상 단원 하나", sort: 1 },
  { id: U2, parentId: null, no: 2, title: "가상 단원 둘", sort: 2 },
  { id: U3, parentId: null, no: 3, title: "가상 단원 셋", sort: 3 },
];
const row = (unitId: string | null, body: Record<string, unknown>, extra: Partial<KeywordSummary> = {}): KeywordSummary => ({
  id: `y-${unitId ?? "subject"}`, subjectId: "s1", unitId, trackId: null, body, status: "published", updatedAt: "2026-12-26T00:00:00Z", ...extra,
});
const kw = (term: string) => ({ keywords: [{ term, desc: "설명", star: true }] });
const SEED = [row(null, { conclusion: "가짜 결론", wrap_up: "가짜 마무리" }), row(U1, kw("하나 키워드")), row(U3, kw("셋 키워드"))];
const none = new Set<string>();

/** 저장소 호출을 기록하는 가짜 */
function tracked(seed: KeywordSummary[] = SEED) {
  const deps = fakeDeps(learner, { summaries: seed });
  const calls: string[] = [];
  const { listSome, list } = deps.summaries;
  deps.summaries.listSome = async (s, pick) => {
    calls.push(`some:${pick.unitId ?? "-"}:${pick.subjectLevel}`);
    return listSome(s, pick);
  };
  deps.summaries.list = async (s) => {
    calls.push("list");
    return list(s);
  };
  return { deps, calls };
}
const terms = (p: { view: { sections: { keywords: { term: string }[] }[] } }) => p.view.sections.flatMap((s) => s.keywords.map((k) => k.term));

describe("키워드 요약 1강씩 보기 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await getSummaryUnitPage(fakeDeps(null), { subjectId: "s1", units: UNITS, hidden: none, requested: null })).ok).toBe(false);
  });

  it("기본 화면: 요약 있는 첫 단원 + 과목 결론·마무리, 본문은 과목 단위 행과 그 단원만 읽는다", async () => {
    const { deps, calls } = tracked();
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: Promise.resolve(UNITS), hidden: Promise.resolve(none), requested: null });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.selected).toBe(U1);
    expect(terms(r.data)).toEqual(["하나 키워드"]);
    expect([r.data.view.conclusion, r.data.view.wrapUp]).toEqual(["가짜 결론", "가짜 마무리"]);
    expect(r.data.choice.items.map((i) => [i.label, i.enabled])).toEqual([["1강 - 가상 단원 하나", true], ["2강 - 가상 단원 둘", false], ["3강 - 가상 단원 셋", true]]);
    expect(r.data.choice.next?.id).toBe(U3);
    expect(r.data.printable).toBe(true);
    expect(calls).toEqual(["some:-:true", `some:${U1}:false`]);
  });

  it("?unit= 로 고른 단원은 첫 묶음에서 함께 읽어 두 번째 읽기가 없다. 결론은 기본 화면에만", async () => {
    const { deps, calls } = tracked();
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: U3 });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.selected).toBe(U3);
    expect(terms(r.data)).toEqual(["셋 키워드"]);
    expect([r.data.view.conclusion, r.data.view.wrapUp]).toEqual([null, null]);
    expect(r.data.choice.prev?.id).toBe(U1);
    expect(calls).toEqual([`some:${U3}:true`]);
  });

  it("숨긴 단원·모르는 단원·uuid 아닌 값은 기본 단원으로 돌아간다", async () => {
    for (const [requested, hidden, want] of [
      [U3, new Set([U3]), U1],
      [id(9), none, U1],
      ["not-a-uuid", none, U1],
      [U1, new Set([U1]), U3],
    ] as const) {
      const { deps } = tracked();
      const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden, requested });
      if (!r.ok) throw new Error(r.error);
      expect(r.data.choice.selected).toBe(want);
      expect(r.data.view.sections.every((s) => s.unitId === want)).toBe(true);
    }
  });

  it("대문자 uuid 주소도 같은 단원: 소문자로 맞춰 첫 묶음에서 읽고 되돌아가지 않는다", async () => {
    const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
    const units: SummaryUnitRef[] = [
      { id: A, parentId: null, no: 1, title: "가상 단원 가", sort: 1 },
      { id: B, parentId: null, no: 2, title: "가상 단원 나", sort: 2 },
    ];
    const { deps, calls } = tracked([row(A, kw("가 키워드")), row(B, kw("나 키워드"))]);
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units, hidden: none, requested: B.toUpperCase() });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.selected).toBe(B);
    expect(terms(r.data)).toEqual(["나 키워드"]);
    expect(calls).toEqual([`some:${B}:true`]);
  });

  it("숨겨서 요약 있는 단원이 하나만 남으면 고르기 줄 없이 그 단원과 결론", async () => {
    const { deps } = tracked();
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: new Set([U1]), requested: null });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.items).toEqual([]);
    expect(terms(r.data)).toEqual(["셋 키워드"]);
    expect(r.data.view.conclusion).toBe("가짜 결론");
  });

  it("과목 단위 문서(unit_id null)의 단원 칸도 고르기 줄에 들어가고, 고른 단원 칸만 보인다", async () => {
    const doc = row(null, { conclusion: "문서 결론", units: [{ unit_path: "2강 - 가상 단원 둘", keywords: [{ term: "둘 키워드", star: true }] }, { unit_path: ["가상 단원 셋"], keywords: [{ term: "문서 셋", star: false }] }] });
    const { deps, calls } = tracked([doc, row(U3, kw("셋 키워드"))]);
    const first = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: null });
    if (!first.ok) throw new Error(first.error);
    expect(first.data.choice.selected).toBe(U2);
    expect(terms(first.data)).toEqual(["둘 키워드"]);
    // U2 는 단원 행이 없으므로(문서 안 칸) 두 번째 읽기를 하지 않는다
    expect(calls).toEqual(["some:-:true"]);
    const third = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: U3 });
    if (!third.ok) throw new Error(third.error);
    expect(terms(third.data)).toEqual(["문서 셋", "셋 키워드"]);
  });

  it("초안 표시는 본문을 읽지 않은 단원의 초안도 반영한다", async () => {
    const { deps } = tracked([row(U1, kw("하나")), row(U3, kw("셋"), { status: "draft" })]);
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: null });
    expect(r.ok && r.data.view.hasDraft).toBe(true);
  });

  it("요약이 하나도 없으면 빈 화면이고 인쇄 링크를 내지 않는다", async () => {
    const r = await getSummaryUnitPage(fakeDeps(learner), { subjectId: "s1", units: UNITS, hidden: none, requested: null });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.selected).toBeNull();
    expect(r.data.view.sections).toEqual([]);
    expect(r.data.printable).toBe(false);
  });

  it("다른 트랙 행은 섞지 않는다 (기본 트랙 행이 있으면 그것)", async () => {
    const { deps } = tracked([row(U1, kw("기본")), row(U2, kw("다른 트랙"), { trackId: "t1" }), row(U3, kw("기본 셋"))]);
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: U2 });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.choice.items.find((i) => i.id === U2)?.enabled).toBe(false);
    expect(terms(r.data)).toEqual(["기본"]);
  });

  it("저장소 오류는 DB 문구 없는 Result 실패", async () => {
    const deps = fakeDeps(learner);
    deps.summaries.listIndex = async () => {
      throw new Error("policy summaries_x violated");
    };
    const r = await getSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: null });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("policy");
  });

  it("단원 목록 읽기 실패도 Result 실패", async () => {
    const r = await getSummaryUnitPage(fakeDeps(learner, { summaries: SEED }), { subjectId: "s1", units: Promise.reject(new Error("x")), hidden: none, requested: null });
    expect(r.ok).toBe(false);
  });
});

describe("게스트 1강씩 보기 use case", () => {
  it("게시 요약만, 고른 단원만 화면에 넘기고 게스트 함수는 한 번만 부른다", async () => {
    const deps = fakeDeps(null, { summaries: [...SEED, row(U2, kw("초안"), { status: "draft" })] });
    let n = 0;
    const { listGuest } = deps.summaries;
    deps.summaries.listGuest = async (s) => {
      n++;
      return listGuest(s);
    };
    const r = await getGuestSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: U3 });
    if (!r.ok) throw new Error(r.error);
    expect(terms(r.data)).toEqual(["셋 키워드"]);
    expect(r.data.choice.items.find((i) => i.id === U2)?.enabled).toBe(false);
    expect(r.data.view.hasDraft).toBe(false);
    expect(n).toBe(1);
  });
  it("저장소 오류는 Result 실패", async () => {
    const deps = fakeDeps(null);
    deps.summaries.listGuest = async () => {
      throw new Error("x");
    };
    expect((await getGuestSummaryUnitPage(deps, { subjectId: "s1", units: UNITS, hidden: none, requested: null })).ok).toBe(false);
  });
});
