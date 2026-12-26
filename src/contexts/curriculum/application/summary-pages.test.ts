import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { fakeDeps, learner } from "./fakes.test-util";
import { getGuestSummaryMap, getGuestSummaryUnit, getSummaryMap, getSummaryUnit, type SummaryUnitPage } from "./summaries";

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
  const { listSome, list, listIndex, listCounts, listWithUnitParts } = deps.summaries;
  deps.summaries.listIndex = async (s) => {
    calls.push("index");
    return listIndex(s);
  };
  deps.summaries.listCounts = async (s) => {
    calls.push("counts");
    return listCounts(s);
  };
  deps.summaries.listSome = async (s, pick) => {
    calls.push(`some:${pick.unitId ?? "-"}:${pick.subjectLevel}`);
    return listSome(s, pick);
  };
  deps.summaries.listWithUnitParts = async (s) => {
    calls.push("parts");
    return listWithUnitParts(s);
  };
  deps.summaries.list = async (s) => {
    calls.push("list");
    return list(s);
  };
  return { deps, calls };
}
const terms = (p: SummaryUnitPage) => p.sections.flatMap((s) => s.keywords.map((k) => k.term));
const unit = async (deps: ReturnType<typeof fakeDeps>, unitId: string, hidden: ReadonlySet<string> = none, units: SummaryUnitRef[] = UNITS) => {
  const r = await getSummaryUnit(deps, { subjectId: "s1", units, hidden, unitId });
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

describe("키워드 요약 목차(지도) use case", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await getSummaryMap(fakeDeps(null), { subjectId: "s1", units: UNITS, hidden: none })).ok).toBe(false);
  });

  it("단원 칸(요약 없는 단원은 흐림)·과목 결론·마무리. 본문은 과목 단위 행만 읽고 단원 행 본문은 읽지 않는다", async () => {
    const { deps, calls } = tracked();
    const r = await getSummaryMap(deps, { subjectId: "s1", units: Promise.resolve(UNITS), hidden: Promise.resolve(none) });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => [s.label, s.enabled])).toEqual([["1강 - 가상 단원 하나", true], ["2강 - 가상 단원 둘", false], ["3강 - 가상 단원 셋", true]]);
    expect([r.data.conclusion, r.data.wrapUp]).toEqual(["가짜 결론", "가짜 마무리"]);
    expect(r.data.extras).toEqual([]);
    expect(r.data.printable).toBe(true);
    expect(calls.sort()).toEqual(["counts", "parts", "some:-:true"]);
  });

  it("요약 있는 칸마다 키워드·★ 수(단원 행 + 과목 문서에서 그 단원에 붙은 칸), 요약 없는 칸은 null", async () => {
    const doc = row(null, { conclusion: "문서 결론", units: [{ unit_path: "3강 - 가상 단원 셋", keywords: [{ term: "문서 셋", star: false }, { term: "문서 셋 별", level: 2 }] }] });
    const u1 = row(U1, { keywords: [{ term: "가", star: true }, { term: "나", star: false }, { term: "다", star: false }] });
    const u3 = row(U3, { keywords: [{ term: "라", star: true }] });
    const { deps } = tracked([doc, u1, u3]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => [s.id, s.counts])).toEqual([
      [U1, { keywords: 3, starred: 1 }],
      [U2, null],
      [U3, { keywords: 3, starred: 2 }],
    ]);
  });

  it("다른 트랙 행의 수는 더하지 않는다", async () => {
    const { deps } = tracked([row(U1, kw("기본")), row(U1, { keywords: [{ term: "다른", star: true }, { term: "트랙", star: true }] }, { id: "y-t1", trackId: "t1" })]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops[0].counts).toEqual({ keywords: 1, starred: 1 });
  });

  it("숨긴 단원(D-053)은 지도에서 빠진다", async () => {
    const { deps } = tracked();
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: new Set([U1]) });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => s.id)).toEqual([U2, U3]);
  });

  it("과목 단위 문서(body.units)의 단원 칸도 켜지고, 단원을 못 찾은 칸은 extras 로", async () => {
    const doc = row(null, {
      conclusion: "문서 결론",
      units: [
        { unit_path: "2강 - 가상 단원 둘", keywords: [{ term: "둘 키워드", star: true }] },
        { unit_path: ["없는 가상 단원"], keywords: [{ term: "떠도는 키워드", star: false }] },
      ],
    });
    const { deps } = tracked([doc]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.filter((s) => s.enabled).map((s) => s.id)).toEqual([U2]);
    expect(r.data.extras.map((s) => s.path)).toEqual([["없는 가상 단원"]]);
  });

  it("초안뿐인 단원은 draft 칸, 게시본이 하나라도 있으면 초안이 아니다. 목차 초안 표시도 켠다", async () => {
    const { deps } = tracked([row(U1, kw("하나")), row(U3, kw("셋"), { status: "draft" })]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => [s.id, s.enabled, s.draft])).toEqual([[U1, true, false], [U2, false, false], [U3, true, true]]);
    expect(r.data.hasDraft).toBe(true);
  });

  it("요약이 하나도 없으면 칸은 모두 흐리고 인쇄 링크를 내지 않는다", async () => {
    const r = await getSummaryMap(fakeDeps(learner), { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.every((s) => !s.enabled)).toBe(true);
    expect(r.data.printable).toBe(false);
  });

  it("다른 트랙 행은 섞지 않는다 (기본 트랙 행이 있으면 그것)", async () => {
    const { deps } = tracked([row(U1, kw("기본")), row(U2, kw("다른 트랙"), { trackId: "t1" }), row(null, { conclusion: "다른 트랙 결론" }, { trackId: "t1" })]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.filter((s) => s.enabled).map((s) => s.id)).toEqual([U1]);
    expect(r.data.conclusion).toBeNull();
  });

  it("단원 행의 경로 칸(body.units 의 unit_path)도 그 경로의 단원에 붙인다: 칸이 켜지고 수에 더하며, 못 찾은 경로는 extras", async () => {
    // 반입기는 만들지 않지만 표가 받는 모양: U1 행이 U2·U1(자기)·없는 단원을 경로로 가리킨다
    const u1 = row(U1, {
      keywords: [{ term: "하나 맨 위", star: true }],
      units: [
        { unit_path: "2강 - 가상 단원 둘", keywords: [{ term: "둘로 가는 칸", star: true }, { term: "둘 둘째", star: false }] },
        { unit_path: ["가상 단원 하나"], keywords: [{ term: "자기 경로 칸", star: false }] },
        { unit_path: "없는 단원", keywords: [{ term: "갈 곳 없음", star: false }] },
      ],
    });
    const { deps } = tracked([u1, row(U3, kw("셋 키워드"))]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => [s.id, s.enabled, s.counts])).toEqual([
      [U1, true, { keywords: 2, starred: 1 }],
      [U2, true, { keywords: 2, starred: 1 }],
      [U3, true, { keywords: 1, starred: 1 }],
    ]);
    expect(r.data.extras.map((e) => [e.path, e.keywords.map((k) => k.term)])).toEqual([[["없는 단원"], ["갈 곳 없음"]]]);
  });

  it("단원 행의 경로 칸이 초안이면 그 칸이 가리키는 단원도 초안 칸 (그 단원에 게시본이 없을 때)", async () => {
    const u1 = row(U1, { keywords: [{ term: "하나" }], units: [{ unit_path: "가상 단원 둘", keywords: [{ term: "둘로" }] }] }, { status: "draft" });
    const { deps } = tracked([u1, row(U3, kw("셋"))]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => [s.id, s.enabled, s.draft])).toEqual([[U1, true, true], [U2, true, true], [U3, true, false]]);
  });

  it("다른 트랙 단원 행의 경로 칸은 쓰지 않는다", async () => {
    const other = row(U1, { units: [{ unit_path: "가상 단원 둘", keywords: [{ term: "다른 트랙" }] }] }, { trackId: "t1" });
    const { deps } = tracked([row(U3, kw("기본")), other]);
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => s.enabled)).toEqual([false, false, true]);
  });

  it("저장소 오류·단원 목록 실패는 DB 문구 없는 Result 실패", async () => {
    const deps = fakeDeps(learner);
    deps.summaries.listCounts = async () => {
      throw new Error("policy summaries_x violated");
    };
    const r = await getSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("policy");
    expect((await getSummaryMap(fakeDeps(learner, { summaries: SEED }), { subjectId: "s1", units: Promise.reject(new Error("x")), hidden: none })).ok).toBe(false);
  });
});

describe("키워드 요약 강 화면 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await getSummaryUnit(fakeDeps(null), { subjectId: "s1", units: UNITS, hidden: none, unitId: U1 })).ok).toBe(false);
  });

  it("그 단원 키워드만, 과목 결론은 없다. 다음 강은 요약 있는 다음 단원(요약 없는 단원은 건너뛴다). 읽기는 한 묶음", async () => {
    const { deps, calls } = tracked();
    const p = await unit(deps, U1);
    if (!p) throw new Error("null");
    expect(p.unit.label).toBe("1강 - 가상 단원 하나");
    expect(terms(p)).toEqual(["하나 키워드"]);
    expect(p.prev).toBeNull();
    expect(p.next?.id).toBe(U3);
    expect(calls.sort()).toEqual(["index", "parts", `some:${U1}:true`]);
  });

  it("마지막 강은 다음 강이 없고 이전 강은 있다", async () => {
    const p = await unit(tracked().deps, U3);
    expect(p?.next).toBeNull();
    expect(p?.prev?.id).toBe(U1);
    expect(p && terms(p)).toEqual(["셋 키워드"]);
  });

  it("요약 없는 단원·숨긴 단원·모르는 단원·uuid 아닌 값은 null(404). uuid 아닌 값은 저장소를 부르지 않는다", async () => {
    expect(await unit(tracked().deps, U2)).toBeNull();
    expect(await unit(tracked().deps, U3, new Set([U3]))).toBeNull();
    expect(await unit(tracked().deps, id(9))).toBeNull();
    const { deps, calls } = tracked();
    expect(await unit(deps, "not-a-uuid")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("숨긴 단원은 다음 강에서도 건너뛴다", async () => {
    const seed = [...SEED, row(U2, kw("둘 키워드"))];
    const p = await unit(tracked(seed).deps, U1, new Set([U2]));
    expect(p?.next?.id).toBe(U3);
  });

  it("대문자 uuid 주소도 같은 단원 (소문자로 맞춰 읽는다)", async () => {
    const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
    const units: SummaryUnitRef[] = [
      { id: A, parentId: null, no: 1, title: "가상 단원 가", sort: 1 },
      { id: B, parentId: null, no: 2, title: "가상 단원 나", sort: 2 },
    ];
    const { deps, calls } = tracked([row(A, kw("가 키워드")), row(B, kw("나 키워드"))]);
    const p = await unit(deps, B.toUpperCase(), none, units);
    expect(p && terms(p)).toEqual(["나 키워드"]);
    expect(p?.prev?.id).toBe(A);
    expect(calls).toContain(`some:${B}:true`);
  });

  it("과목 단위 문서의 칸과 단원 행이 같은 단원이면 한 칸으로 합친다", async () => {
    const doc = row(null, { units: [{ unit_path: ["가상 단원 셋"], keywords: [{ term: "문서 셋", star: false }] }] });
    const p = await unit(tracked([doc, row(U3, kw("셋 키워드"))]).deps, U3);
    expect(p?.sections).toHaveLength(1);
    expect(p && terms(p)).toEqual(["문서 셋", "셋 키워드"]);
  });

  it("과목 단위 문서에만 있는 단원도 강 화면이 열린다", async () => {
    const doc = row(null, { units: [{ unit_path: "2강 - 가상 단원 둘", keywords: [{ term: "둘 키워드", star: true }] }] });
    const p = await unit(tracked([doc, row(U1, kw("하나"))]).deps, U2);
    expect(p && terms(p)).toEqual(["둘 키워드"]);
    expect(p?.prev?.id).toBe(U1);
  });

  it("초안 표시: 그 단원 행이 초안이면 켜고, 다른 단원의 초안은 반영하지 않는다", async () => {
    const seed = [row(U1, kw("하나")), row(U3, kw("셋"), { status: "draft" })];
    expect((await unit(tracked(seed).deps, U3))?.hasDraft).toBe(true);
    expect((await unit(tracked(seed).deps, U1))?.hasDraft).toBe(false);
  });

  it("목록을 읽은 뒤 그 단원의 유일한 요약 행이 지워졌으면(본문 읽기에 없음) 빈 화면 대신 null(404)", async () => {
    const { deps } = tracked();
    const { listSome } = deps.summaries;
    deps.summaries.listSome = async (s, pick) => (await listSome(s, pick)).filter((r) => r.unitId !== U3);
    expect(await unit(deps, U3)).toBeNull();
  });

  it("다른 단원 행의 경로 칸이 이 단원을 가리키면 강 화면에 나온다 (그 칸만 있는 단원도 열린다)", async () => {
    const u1 = row(U1, { keywords: [{ term: "하나 맨 위" }], units: [{ unit_path: "2강 - 가상 단원 둘", keywords: [{ term: "둘로 가는 칸" }] }] });
    const seed = [u1, row(U3, kw("셋 키워드"))];
    const two = await unit(tracked(seed).deps, U2);
    expect(two && terms(two)).toEqual(["둘로 가는 칸"]);
    expect([two?.prev?.id, two?.next?.id]).toEqual([U1, U3]);
    // U1 화면에는 U2 로 간 칸이 없다
    const one = await unit(tracked(seed).deps, U1);
    expect(one && terms(one)).toEqual(["하나 맨 위"]);
  });

  it("자기 단원을 경로로 가리킨 칸은 한 번만 나온다", async () => {
    const u1 = row(U1, { keywords: [{ term: "맨 위" }], units: [{ unit_path: "가상 단원 하나", keywords: [{ term: "자기 경로" }] }, { keywords: [{ term: "경로 없음" }] }] });
    const p = await unit(tracked([u1]).deps, U1);
    expect(p?.sections).toHaveLength(1);
    expect(p && terms(p)?.sort()).toEqual(["경로 없음", "맨 위", "자기 경로"].sort());
  });

  it("초안 표시: 이 단원을 가리킨 다른 단원 행의 경로 칸이 초안이면 켠다", async () => {
    const u1 = row(U1, { units: [{ unit_path: "가상 단원 둘", keywords: [{ term: "둘로" }] }] }, { status: "draft" });
    expect((await unit(tracked([u1, row(U2, kw("둘"))]).deps, U2))?.hasDraft).toBe(true);
    expect((await unit(tracked([u1, row(U3, kw("셋"))]).deps, U3))?.hasDraft).toBe(false);
  });

  it("다른 트랙의 단원은 열리지 않는다 (기본 트랙 행이 있으면 그것)", async () => {
    expect(await unit(tracked([row(U1, kw("기본")), row(U2, kw("다른 트랙"), { trackId: "t1" })]).deps, U2)).toBeNull();
  });

  it("저장소 오류는 DB 문구 없는 Result 실패", async () => {
    const deps = fakeDeps(learner);
    deps.summaries.listSome = async () => {
      throw new Error("policy summaries_x violated");
    };
    const r = await getSummaryUnit(deps, { subjectId: "s1", units: UNITS, hidden: none, unitId: U1 });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("policy");
  });
});

describe("게스트 목차·강 화면 use case", () => {
  const guestDeps = () => {
    const deps = fakeDeps(null, { summaries: [...SEED, row(U2, kw("초안"), { status: "draft" })] });
    const counter = { n: 0 };
    const { listGuest } = deps.summaries;
    deps.summaries.listGuest = async (s) => {
      counter.n++;
      return listGuest(s);
    };
    return { deps, counter };
  };

  it("목차: 게시 요약만으로 칸을 정하고 게스트 함수는 한 번만 부른다", async () => {
    const { deps, counter } = guestDeps();
    const r = await getGuestSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => s.enabled)).toEqual([true, false, true]);
    expect(r.data.conclusion).toBe("가짜 결론");
    expect(r.data.hasDraft).toBe(false);
    expect(counter.n).toBe(1);
  });

  it("목차 수: 게스트 함수가 준 본문으로 서버가 센다(초안 단원은 수도 없다)", async () => {
    const { deps } = guestDeps();
    const r = await getGuestSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.stops.map((s) => s.counts)).toEqual([{ keywords: 1, starred: 1 }, null, { keywords: 1, starred: 1 }]);
  });

  it("강 화면: 과목 전체를 한 번 읽어 서버에서 그 단원만 남긴다. 초안 단원은 404", async () => {
    const { deps, counter } = guestDeps();
    const r = await getGuestSummaryUnit(deps, { subjectId: "s1", units: UNITS, hidden: none, unitId: U3 });
    if (!r.ok || !r.data) throw new Error("fail");
    expect(terms(r.data)).toEqual(["셋 키워드"]);
    expect(r.data.prev?.id).toBe(U1);
    expect(counter.n).toBe(1);
    const draft = await getGuestSummaryUnit(guestDeps().deps, { subjectId: "s1", units: UNITS, hidden: none, unitId: U2 });
    expect(draft.ok && draft.data).toBeNull();
  });

  it("게스트도 단원 행의 경로 칸을 그 단원에 붙인다", async () => {
    const u1 = row(U1, { keywords: [{ term: "하나" }], units: [{ unit_path: "가상 단원 둘", keywords: [{ term: "둘로", star: true }] }] });
    const deps = fakeDeps(null, { summaries: [u1] });
    const map = await getGuestSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none });
    if (!map.ok) throw new Error(map.error);
    expect(map.data.stops.map((s) => s.counts)).toEqual([{ keywords: 1, starred: 0 }, { keywords: 1, starred: 1 }, null]);
    const two = await getGuestSummaryUnit(deps, { subjectId: "s1", units: UNITS, hidden: none, unitId: U2 });
    expect(two.ok && two.data && terms(two.data)).toEqual(["둘로"]);
  });

  it("저장소 오류는 Result 실패", async () => {
    const deps = fakeDeps(null);
    deps.summaries.listGuest = async () => {
      throw new Error("x");
    };
    expect((await getGuestSummaryMap(deps, { subjectId: "s1", units: UNITS, hidden: none })).ok).toBe(false);
    expect((await getGuestSummaryUnit(deps, { subjectId: "s1", units: UNITS, hidden: none, unitId: U1 })).ok).toBe(false);
  });
});
