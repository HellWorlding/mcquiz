import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { flattenTree } from "@/contexts/catalog";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { expandHiddenUnits, pruneTree, resolveQuizIds, type LearningDeps } from "@/contexts/learning";
import { makeLearningDeps } from "@/contexts/learning/server";
import { toPracticeOverviewView } from "@/contexts/learning/domain/practice-overview";
import { unitRoundInfo } from "@/contexts/learning/domain/unit-round-info";
import { practiceOverviewReadModel } from "@/contexts/learning/infrastructure/supabase/stats.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 단원 줄의 "남은 N문항"(practice_overview → unitRoundInfo.remaining) 과 "남은 문항 풀기"(단원 범위 + under=rounds+1 → resolveQuizIds)
 * 가 같은 문항 수인지. 상위 단원 + 하위 2개(하나는 숨김) + 개념 확인 문항 + 문항마다 다른 풀이 횟수로 본다.
 * 숨긴 단원 문항·개념 확인 문항은 회독 집계와 퀴즈 양쪽에서 빠져야 한다.
 */
describe("남은 문항 수 = 남은 문항 풀기 문항 수", () => {
  const admin = serviceDb();
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let deps: LearningDeps;
  let db: Awaited<ReturnType<typeof userDb>>["db"];
  let userId: string;
  let user: CurrentUser;
  const u: Record<"P" | "A" | "H", string> = { P: "", A: "", H: "" };
  const q: Record<string, string> = {};

  const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
    if (r.error || r.data == null) throw r.error ?? new Error("시드 실패");
    return r.data as NonNullable<T>;
  };
  const attempt = async (key: string, times: number) => {
    for (let i = 0; i < times; i++) {
      const { error } = await admin.schema("learning").from("attempts").insert({ user_id: userId, question_id: q[key], selected_ord: 1, is_correct: true });
      if (error) throw error;
    }
  };

  /** 화면과 같은 길: practice_overview → 숨긴 단원 뺀 트리 → unitRoundInfo */
  async function screenInfo(unitId: string) {
    const o = toPracticeOverviewView(await practiceOverviewReadModel(db).practiceOverview(subject.id));
    const tree = await makeCatalogApi(db, user).unitTree(subject.id);
    const units = pruneTree(tree, expandHiddenUnits(flattenTree(tree), o.hiddenUnitIds));
    const info = unitRoundInfo(units, o.unitRounds, o.unitProgress, o.unitRoundScores).get(unitId);
    if (!info) throw new Error("회독 정보 없음");
    return info;
  }
  /** "남은 문항 풀기" 버튼이 여는 퀴즈의 문항 */
  async function remainingQuiz(unitId: string, rounds: number) {
    const r = await resolveQuizIds(deps, { scope: { kind: "units", subjectId: subject.id, unitIds: [unitId] }, filter: "all", order: { kind: "seq", offset: 0 }, count: "all", under: rounds + 1 });
    if (!r.ok) throw new Error(r.error);
    return r.data.ids;
  }

  beforeAll(async () => {
    subject = await tempSubject("public");
    const email = "round-remaining@test.local";
    const me = await userDb(email);
    db = me.db;
    userId = me.id;
    user = { id: me.id, email, displayName: null, isAdmin: false, aiLimit: null };
    deps = makeLearningDeps(db, user, { catalog: makeCatalogApi(db, user) });

    const cat = admin.schema("catalog");
    u.P = must(await cat.from("units").insert({ subject_id: subject.id, no: 1, title: "가상 상위", sort: 1 }).select("id").single()).id;
    u.A = must(await cat.from("units").insert({ subject_id: subject.id, parent_id: u.P, no: 1, title: "가상 하위 보임", sort: 1 }).select("id").single()).id;
    u.H = must(await cat.from("units").insert({ subject_id: subject.id, parent_id: u.P, no: 2, title: "가상 하위 숨김", sort: 2 }).select("id").single()).id;
    const set = must(await cat.from("question_sets").insert({ subject_id: subject.id, title: "가상 세트" }).select("id").single());
    const specs: [key: string, unit: string][] = [
      ["p1", u.P],
      ["a1", u.A],
      ["a2", u.A],
      ["a3", u.A],
      ["h1", u.H],
      ["h2", u.H],
    ];
    for (const [i, [key, unitId]] of specs.entries()) {
      q[key] = must(await cat.from("questions").insert({ subject_id: subject.id, set_id: set.id, unit_id: unitId, ord: i + 1, prompt: `지어낸 문항 ${key}`, correct_choice: 1, choice_count: 4 }).select("id").single()).id;
    }
    // 개념 확인 문항: 게시 레슨에 붙어야 학습자에게 읽힌다. 회독 집계에 들지 않으므로 남은 문항에도 들면 안 된다
    const lesson = must(await admin.schema("curriculum").from("lessons").insert({ subject_id: subject.id, unit_id: u.A, title: "가상 레슨", body_md: "## 지어낸 본문", status: "published" }).select("id").single());
    q.check = must(await cat.from("questions").insert({ subject_id: subject.id, set_id: null, lesson_id: lesson.id, unit_id: u.A, ord: 99, kind: "check", prompt: "지어낸 확인 문항", correct_choice: 1, choice_count: 4 }).select("id").single()).id;
    const { error } = await cat.from("choices").insert(Object.values(q).flatMap((id) => [1, 2, 3, 4].map((ord) => ({ question_id: id, ord, text: `선지 ${ord}`, explanation: null }))));
    if (error) throw error;
    const hidden = await admin.schema("learning").from("hidden_items").insert({ user_id: userId, kind: "unit", target_id: u.H });
    if (hidden.error) throw hidden.error;
  });
  afterAll(async () => {
    await admin.schema("learning").from("hidden_items").delete().eq("user_id", userId).eq("target_id", u.H);
    await subject?.cleanup();
  });

  it("첫 회독 미완(0회독, under=1): 남은 수와 퀴즈 문항이 같다 — 숨김·개념 확인 문항은 어느 쪽에도 없다", async () => {
    await attempt("p1", 1);
    await attempt("a1", 1);
    await attempt("a3", 2);
    // 상위(보이는 범위 p1·a1·a2·a3): 0회독, 남은 a2 하나
    const info = await screenInfo(u.P);
    expect(info).toMatchObject({ rounds: 0, progressed: 3, remaining: 1, total: 4 });
    const ids = await remainingQuiz(u.P, info.rounds);
    expect(ids).toEqual([q.a2]);
    expect(ids.length).toBe(info.remaining);
  });

  it("1회독 이상(under=2): 상위·하위 모두 남은 수와 퀴즈 문항이 같다", async () => {
    await attempt("a2", 1);
    // 풀이 횟수: p1 1, a1 1, a2 1, a3 2 → 상위 1회독, 남은 p1·a1·a2
    const parent = await screenInfo(u.P);
    expect(parent).toMatchObject({ rounds: 1, progressed: 1, remaining: 3, total: 4 });
    const pIds = await remainingQuiz(u.P, parent.rounds);
    expect([...pIds].sort()).toEqual([q.p1, q.a1, q.a2].sort());
    expect(pIds.length).toBe(parent.remaining);

    const child = await screenInfo(u.A);
    expect(child).toMatchObject({ rounds: 1, remaining: 2, total: 3 });
    const aIds = await remainingQuiz(u.A, child.rounds);
    expect([...aIds].sort()).toEqual([q.a1, q.a2].sort());
    expect(aIds.length).toBe(child.remaining);
  });

  it("2회독 진행(under=3): 모두 2번 이상이면 rounds 2, 남은 것은 다시 전부에서 센다", async () => {
    await attempt("p1", 1);
    await attempt("a1", 1);
    await attempt("a2", 1);
    await attempt("a3", 1);
    // p1 2, a1 2, a2 2, a3 3 → 2회독, 남은 p1·a1·a2
    const info = await screenInfo(u.P);
    expect(info).toMatchObject({ rounds: 2, progressed: 1, remaining: 3 });
    const ids = await remainingQuiz(u.P, info.rounds);
    expect(ids.length).toBe(info.remaining);
    expect(ids).not.toContain(q.check);
    expect(ids).not.toContain(q.h1);
  });
});
