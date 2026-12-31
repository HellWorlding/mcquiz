import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, Json } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 문제 풀기 과목 화면 읽기 모델 learning.practice_overview (20261226150259) 와 unit_progress 과목 거름 (20261226150300).
 * 새 함수 한 번의 결과가 옛 RPC·조회 다섯 개(question_counts_by_unit, unit_attempt_counts, unit_round_scores, unit_progress,
 * 끝내지 않은 퀴즈 최근 10개)와 같은지, 그리고 RLS 대로 비회원·게스트에게는 제한 과목의 아무것도 주지 않는지 본다.
 * 화면이 사용자 조회를 기다리지 않도록 함께 주는 내가 숨긴 단원(hidden_unit_ids)·로그인 여부(signed_in)도 본다.
 */
type Db = Awaited<ReturnType<typeof userDb>>["db"];
type Row = Record<string, unknown>;
type Overview = { counts: Row[]; attempt_counts: Row[]; round_scores: Row[]; progress: Row[]; sessions: Row[]; hidden_unit_ids: string[]; signed_in: boolean };

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
/** 순서와 상관없이 비교하려고 행을 JSON 문자열 순으로 정렬한다 */
const sorted = (rows: readonly unknown[] | null | undefined) => [...(rows ?? [])].map((r) => JSON.stringify(r, Object.keys(r as Row).sort())).sort();
/** 게스트의 빈 결과. 로그인 사용자의 빈 결과는 signed_in 만 true */
const EMPTY: Overview = { counts: [], attempt_counts: [], round_scores: [], progress: [], sessions: [], hidden_unit_ids: [], signed_in: false };
const SIGNED_IN_EMPTY: Overview = { ...EMPTY, signed_in: true };

async function overview(db: Db | ReturnType<typeof anon>, subjectId: string): Promise<Overview> {
  const r = await db.schema("learning").rpc("practice_overview", { p_subject: subjectId });
  expect(r.error).toBeNull();
  return r.data as unknown as Overview;
}

/** 옛 화면이 보내던 다섯 읽기 (사용자 세션, RLS) */
async function oldReads(db: Db, subjectId: string) {
  const l = db.schema("learning");
  const [counts, ac, rs, pg, ses] = await Promise.all([
    db.schema("catalog").rpc("question_counts_by_unit", { p_subject: subjectId }),
    l.rpc("unit_attempt_counts", { p_subject: subjectId }),
    l.rpc("unit_round_scores", { p_subject: subjectId }),
    l.rpc("unit_progress", { p_subject: subjectId }),
    l.from("quiz_sessions").select("id, title, position, question_ids, updated_at").eq("subject_id", subjectId).eq("finished", false).order("updated_at", { ascending: false }).limit(10),
  ]);
  expect([counts.error, ac.error, rs.error, pg.error, ses.error]).toEqual([null, null, null, null, null]);
  return {
    counts: counts.data!,
    attempt_counts: ac.data!,
    round_scores: rs.data!,
    progress: pg.data!,
    sessions: ses.data!.map((s) => ({ id: s.id, title: s.title, position: s.position, total: s.question_ids.length, updated_at: s.updated_at })),
  };
}

describe("문제 풀기 화면 읽기 모델 practice_overview", () => {
  const admin = serviceDb();
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let other: Awaited<ReturnType<typeof tempSubject>>;
  let pub: Awaited<ReturnType<typeof tempSubject>>;
  let member: { db: Db; id: string };
  let outsider: { db: Db; id: string };
  let adminUser: { db: Db; id: string };
  const q: Record<string, string> = {};
  const units: Record<string, string> = {};
  const sessionIds: string[] = [];

  const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
    if (r.error) throw r.error;
    return r.data as NonNullable<T>;
  };

  /** 과목에 단원·세트·문항(선지 4개)을 만든다. 문항 키 → id */
  async function seedQuestions(subjectId: string, specs: [key: string, unitKey: string | null][]) {
    const cat = admin.schema("catalog");
    const set = must(await cat.from("question_sets").insert({ subject_id: subjectId, title: `가상 세트 ${tag}` }).select("id").single());
    for (const [i, [key, unitKey]] of specs.entries()) {
      if (unitKey && !units[unitKey]) units[unitKey] = must(await cat.from("units").insert({ subject_id: subjectId, title: `가상 단원 ${unitKey} ${tag}` }).select("id").single()).id;
      const row = must(
        await cat
          .from("questions")
          .insert({ subject_id: subjectId, set_id: set.id, unit_id: unitKey ? units[unitKey] : null, ord: i + 1, prompt: `지어낸 문항 ${key} ${tag}`, correct_choice: 1 })
          .select("id")
          .single(),
      );
      q[key] = row.id;
      const c = await cat.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: row.id, ord, text: `선지 ${ord}`, is_correct: ord === 1 })));
      if (c.error) throw c.error;
    }
  }

  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    other = await tempSubject("restricted");
    pub = await tempSubject("public");
    member = await userDb(`po-member-${tag}@example.com`);
    outsider = await userDb(`po-outsider-${tag}@example.com`);
    adminUser = await userDb(`po-admin-${tag}@example.com`, undefined, { admin: true });
    must(await admin.schema("access").from("subject_members").insert([{ subject_id: subject.id, user_id: member.id }, { subject_id: other.id, user_id: member.id }]).select("subject_id"));

    // 제한 과목: 단원 u1(문항 3) · u2(문항 1) · 단원 없음(문항 2). 공개 과목: 단원 p(문항 2) · 단원 없음(문항 1). 다른 과목: 문항 1
    await seedQuestions(subject.id, [["a", "u1"], ["b", "u1"], ["c", "u1"], ["d", "u2"], ["e", null], ["f", null]]);
    await seedQuestions(pub.id, [["p1", "p"], ["p2", "p"], ["p3", null]]);
    await seedQuestions(other.id, [["x", "x"]]);

    // 풀이: 맞음·틀림 여러 번(회독 1·2·3), 헷갈림만(채점 안 됨), 정오는 null 이지만 고른 선지가 있는 풀이(트리거가 attempt_choices 를 채워
    // 채점된 풀이로 센다), 단원 없는 문항, 비회원의 풀이(보이면 안 된다)
    const at = (userId: string, key: string, ord: number | null, isCorrect: boolean | null, min: number) => ({
      user_id: userId,
      question_id: q[key],
      selected_ord: ord,
      is_correct: isCorrect,
      confused: ord === null,
      created_at: minutesAgo(min),
    });
    must(
      await admin
        .schema("learning")
        .from("attempts")
        .insert([
          at(member.id, "a", 2, false, 50),
          at(member.id, "a", 1, true, 40),
          at(member.id, "a", 1, true, 30),
          at(member.id, "b", 1, true, 45),
          at(member.id, "c", null, null, 44),
          at(member.id, "c", 2, null, 43),
          at(member.id, "d", 3, false, 20),
          at(member.id, "e", 1, true, 10),
          at(member.id, "x", 1, true, 5),
          at(outsider.id, "b", 2, false, 15),
          at(outsider.id, "f", 1, true, 15),
        ])
        .select("id"),
    );

    // 끝내지 않은 퀴즈 둘(새 답 모양·옛 답 모양) + 끝낸 퀴즈 + 다른 과목 퀴즈 + 비회원 퀴즈.
    // 퀴즈 1 에는 다른 과목 문항(x)이 섞여 있다(저장함의 /quiz?ids=… 는 첫 문항의 과목을 세션 과목으로 쓴다): 진행에서는 빠지고 개수(total)에는 든다
    const ses = (userId: string, subjectId: string, title: string, ids: string[], answers: { [k: string]: Json }, finished: boolean, min: number) => ({
      user_id: userId,
      subject_id: subjectId,
      title,
      question_ids: ids,
      position: 1,
      answers,
      finished,
      updated_at: minutesAgo(min),
    });
    const rows = must(
      await admin
        .schema("learning")
        .from("quiz_sessions")
        .insert([
          ses(member.id, subject.id, "가상 퀴즈 1", [q.a, q.b, q.d, q.e, q.x], { [q.a]: { selectedOrds: [1] }, [q.d]: { selectedOrds: [] }, [q.x]: { selectedOrds: [1] } }, false, 30),
          ses(member.id, subject.id, "가상 퀴즈 2", [q.c, q.f], { [q.c]: { selectedOrd: 2 } }, false, 10),
          ses(member.id, subject.id, "끝낸 퀴즈", [q.a], {}, true, 5),
          ses(member.id, other.id, "다른 과목 퀴즈", [q.x], {}, false, 3),
          ses(outsider.id, subject.id, "비회원 퀴즈", [q.a, q.b], {}, false, 2),
        ])
        .select("id"),
    );
    sessionIds.push(...rows.map((r) => r.id));

    // 숨긴 단원: 회원은 이 과목 u2 와 다른 과목 x 를, 비회원은 이 과목 u1 을 숨겼다
    must(
      await admin
        .schema("learning")
        .from("hidden_items")
        .insert([
          { user_id: member.id, kind: "unit", target_id: units.u2 },
          { user_id: member.id, kind: "unit", target_id: units.x },
          { user_id: member.id, kind: "subject", target_id: other.id },
          { user_id: outsider.id, kind: "unit", target_id: units.u1 },
        ])
        .select("target_id"),
    );
  });

  afterAll(async () => {
    if (sessionIds.length) await admin.schema("learning").from("quiz_sessions").delete().in("id", sessionIds);
    const users = [member?.id, outsider?.id].filter(Boolean) as string[];
    if (users.length) await admin.schema("learning").from("hidden_items").delete().in("user_id", users);
    await Promise.all([subject?.cleanup(), other?.cleanup(), pub?.cleanup()]);
  });

  it("회원: 함수 한 번의 결과가 옛 다섯 읽기와 같다", async () => {
    const [now, old] = await Promise.all([overview(member.db, subject.id), oldReads(member.db, subject.id)]);
    for (const key of ["counts", "attempt_counts", "round_scores", "progress"] as const) expect(sorted(now[key]), key).toEqual(sorted(old[key]));
    // 끝내지 않은 퀴즈는 최근 순서까지 같다
    expect(now.sessions).toEqual(old.sessions);
    // 비어 있는 결과끼리 같은 것이 아님을 확인
    expect(sorted(now.counts)).toEqual(sorted([{ unit_id: units.u1, n: 3 }, { unit_id: units.u2, n: 1 }, { unit_id: null, n: 2 }]));
    expect(now.sessions.map((s) => [s.title, s.total])).toEqual([
      ["가상 퀴즈 2", 2],
      ["가상 퀴즈 1", 5],
    ]);
    expect(now.round_scores.find((r) => r.unit_id === units.u1 && r.round_no === 3)).toMatchObject({ n: 1, n_correct: 1 });
    expect(now.attempt_counts.find((r) => r.unit_id === null && r.attempts === 1)).toMatchObject({ n: 1, n_correct: 1 });
    // 정오 null + 고른 선지 있음(c)은 채점된 풀이: u1 의 1번 푼 문항은 b·c 둘이고, 맞은 것은 b 하나(c 의 최근 정오는 null)
    expect(now.attempt_counts.find((r) => r.unit_id === units.u1 && r.attempts === 1)).toMatchObject({ n: 2, n_correct: 1 });
    expect(now.round_scores.find((r) => r.unit_id === units.u1 && r.round_no === 1)).toMatchObject({ n: 3, n_correct: 1 });
    // 진행: 퀴즈 1 의 u1 은 2문항 중 1개 답함(새 모양), u2 는 빈 목록이라 안 답함, 다른 과목 문항 x 는 답했어도 행이 없다 · 퀴즈 2 의 u1 은 옛 모양으로 답함
    expect(sorted(now.progress)).toEqual(
      sorted([
        { session_id: sessionIds[0], unit_id: units.u1, covered: 2, answered: 1 },
        { session_id: sessionIds[0], unit_id: units.u2, covered: 1, answered: 0 },
        { session_id: sessionIds[0], unit_id: null, covered: 1, answered: 0 },
        { session_id: sessionIds[1], unit_id: units.u1, covered: 1, answered: 1 },
        { session_id: sessionIds[1], unit_id: null, covered: 1, answered: 0 },
      ]),
    );
  });

  it("숨긴 단원은 이 과목의 내 단원 숨김만, 로그인 여부는 true", async () => {
    const now = await overview(member.db, subject.id);
    // 다른 과목 단원(x)·과목 숨김·남의 숨김(비회원의 u1)은 싣지 않는다. 하위 단원 펼치기는 앱이 단원 트리로 한다
    expect(now.hidden_unit_ids).toEqual([units.u2]);
    expect(now.signed_in).toBe(true);
    expect((await overview(member.db, other.id)).hidden_unit_ids).toEqual([units.x]);
  });

  it("세션 요약에는 문항 id 배열을 싣지 않는다 (개수만)", async () => {
    const now = await overview(member.db, subject.id);
    for (const s of now.sessions) expect(Object.keys(s).sort()).toEqual(["id", "position", "title", "total", "updated_at"]);
  });

  it("비회원: 제한 과목은 아무것도 주지 않는다 (자기 풀이·퀴즈가 있어도)", async () => {
    // 로그인은 했으므로 signed_in 만 true. 자기가 숨긴 u1 도 읽을 수 없는 과목이라 싣지 않는다
    expect(await overview(outsider.db, subject.id)).toEqual(SIGNED_IN_EMPTY);
    // 옛 문항 수·풀이 RPC 도 비회원에게는 비어 있다 (같은 RLS)
    const old = await oldReads(outsider.db, subject.id);
    expect([old.counts, old.attempt_counts, old.round_scores, old.progress]).toEqual([[], [], [], []]);
  });

  it("게스트(anon): 제한 과목은 빈 값, 공개 과목은 문항 수만 (옛 question_counts_by_unit 과 같다)", async () => {
    const a = anon();
    expect(await overview(a, subject.id)).toEqual(EMPTY);
    const now = await overview(a, pub.id);
    const old = await a.schema("catalog").rpc("question_counts_by_unit", { p_subject: pub.id });
    expect(old.error).toBeNull();
    expect(sorted(now.counts)).toEqual(sorted(old.data));
    expect(sorted(now.counts)).toEqual(sorted([{ unit_id: units.p, n: 2 }, { unit_id: null, n: 1 }]));
    expect({ ...now, counts: [] }).toEqual(EMPTY);
  });

  it("관리자: 멤버가 아니어도 제한 과목의 문항 수를 받는다 (옛 읽기와 같다)", async () => {
    const [now, old] = await Promise.all([overview(adminUser.db, subject.id), oldReads(adminUser.db, subject.id)]);
    for (const key of ["counts", "attempt_counts", "round_scores", "progress"] as const) expect(sorted(now[key]), key).toEqual(sorted(old[key]));
    expect(now.sessions).toEqual(old.sessions);
    expect(sorted(now.counts)).toEqual(sorted([{ unit_id: units.u1, n: 3 }, { unit_id: units.u2, n: 1 }, { unit_id: null, n: 2 }]));
    expect(now.signed_in).toBe(true);
  });

  it("끝내지 않은 퀴즈가 11개면 최근 10개만, 옛 조회와 같은 순서로 준다 (진행은 11개 모두)", async () => {
    const many = must(
      await admin
        .schema("learning")
        .from("quiz_sessions")
        .insert(
          Array.from({ length: 11 }, (_, i) => ({
            user_id: member.id,
            subject_id: pub.id,
            title: `가상 퀴즈 많이 ${i + 1}`,
            question_ids: [q.p1, q.p3],
            position: 0,
            // 이어서 풀기는 답한 세션만 센다(learning.session_has_answer) → 모두 답을 넣는다 (새 모양·옛 모양 번갈아)
            answers: i % 2 ? { [q.p1]: { selectedOrds: [2] } } : { [q.p3]: { selectedOrd: 1 } },
            finished: false,
            updated_at: minutesAgo(100 - i),
          })),
        )
        .select("id"),
    );
    sessionIds.push(...many.map((r) => r.id));
    const [now, old] = await Promise.all([overview(member.db, pub.id), oldReads(member.db, pub.id)]);
    expect(now.sessions).toHaveLength(10);
    expect(now.sessions).toEqual(old.sessions);
    // 가장 오래된 1번 퀴즈가 빠진다
    expect(now.sessions.map((s) => s.title)).toEqual(Array.from({ length: 10 }, (_, i) => `가상 퀴즈 많이 ${11 - i}`));
    expect(sorted(now.progress)).toEqual(sorted(old.progress));
    expect(new Set(now.progress.map((r) => r.session_id)).size).toBe(11);
  });

  it("unit_progress: 과목으로 걸러도 끝내지 않은 퀴즈의 진행은 그대로다 (다른 과목 퀴즈는 빠진다)", async () => {
    const r = await member.db.schema("learning").rpc("unit_progress", { p_subject: other.id });
    expect(r.error).toBeNull();
    expect(r.data).toEqual([{ session_id: sessionIds[3], unit_id: units.x, covered: 1, answered: 0 }]);
  });
});
