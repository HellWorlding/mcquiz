import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

/**
 * 복수 정답 1/12 확장 마이그레이션 (PRD-multi-answer §4.1).
 * MA1 선지 정답 표시는 null 이 아니다 · MA6 고른 선지는 본인 것만 · MA7 cascade · MA8 이관 동치 ·
 * 동기화: 옛 경로(correct_choice·selected_ord 만 쓰는 쓰기)가 새 구조에 반영된다.
 */
type Db = Awaited<ReturnType<typeof userDb>>["db"];
const MIGRATION = "20261224203411_multi_answer_expand";
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

/** 문항별 {정답 ord}·풀이별 {고른 ord}·답안별 {고른 ord} 가 옛 열과 다른 행 수 (MA8). where 로 범위를 좁힌다 */
const mismatchSql = (subject: string) => `
  select (select count(*) from catalog.choices c join catalog.questions q on q.id = c.question_id where q.subject_id = '${subject}' and c.is_correct is null)
   + (select count(*) from catalog.questions q where q.subject_id = '${subject}'
        and array(select c.ord from catalog.choices c where c.question_id = q.id and c.is_correct order by c.ord)
            is distinct from (case when q.correct_choice is null then '{}'::int[] else array[q.correct_choice] end))
   + (select count(*) from learning.attempts a join catalog.questions q on q.id = a.question_id where q.subject_id = '${subject}'
        and array(select c.ord from learning.attempt_choices c where c.attempt_id = a.id order by c.ord)
            is distinct from (case when a.selected_ord is null then '{}'::int[] else array[a.selected_ord] end))
   + (select count(*) from learning.exam_answers e join learning.exam_sittings s on s.id = e.sitting_id where s.subject_id = '${subject}'
        and array(select c.ord from learning.exam_answer_choices c where c.sitting_id = e.sitting_id and c.question_id = e.question_id order by c.ord)
            is distinct from (case when e.selected_ord is null then '{}'::int[] else array[e.selected_ord] end));`;

describe("복수 정답 확장: 선지 정답 표시·고른 선지 표", () => {
  const admin = serviceDb();
  const cat = () => admin.schema("catalog");
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let setId: string;
  let owner: Db;
  let ownerId: string;
  let other: Db;
  let boss: Db;
  let examSitting: string;

  /** 옛 반입 경로처럼: 문항을 correct_choice 와 함께 넣고 선지는 is_correct 없이 넣는다 */
  const oldQuestion = async (correct: number | null, n = 4) => {
    const q = await cat().from("questions").insert({ subject_id: subject.id, set_id: setId, ord: 1, prompt: `지어낸 문항 ${tag}`, choice_count: n, correct_choice: correct }).select("id").single();
    if (q.error) throw q.error;
    const c = await cat().from("choices").insert(Array.from({ length: n }, (_, i) => ({ question_id: q.data.id, ord: i + 1, text: `선지 ${i + 1}` })));
    if (c.error) throw c.error;
    return q.data.id;
  };
  const correctOrds = async (questionId: string) => {
    const { data, error } = await cat().from("choices").select("ord, is_correct").eq("question_id", questionId).order("ord");
    if (error) throw error;
    return data.filter((c) => c.is_correct).map((c) => c.ord);
  };
  const oldAttempt = async (db: Db, userId: string, questionId: string, ord: number | null) => {
    const { data, error } = await db.schema("learning").from("attempts").insert({ user_id: userId, question_id: questionId, selected_ord: ord, is_correct: null, confused: ord === null }).select("id").single();
    if (error) throw error;
    return data.id;
  };

  beforeAll(async () => {
    subject = await tempSubject("public");
    const set = await cat().from("question_sets").insert({ subject_id: subject.id, title: `세트 ${tag}` }).select("id").single();
    if (set.error) throw set.error;
    setId = set.data.id;
    ({ db: owner, id: ownerId } = await userDb(`ma-owner-${tag}@example.com`));
    other = (await userDb(`ma-other-${tag}@example.com`)).db;
    boss = (await userDb(`ma-boss-${tag}@example.com`, undefined, { admin: true })).db;
  });
  afterAll(async () => subject?.cleanup());

  it("MA1: 선지 정답 표시는 기본 false 이고 null 을 넣을 수 없다", async () => {
    const q = await oldQuestion(null);
    const { data } = await cat().from("choices").select("is_correct").eq("question_id", q);
    expect(data!.map((c) => c.is_correct)).toEqual([false, false, false, false]);
    const bad = await cat().from("choices").insert({ question_id: q, ord: 9, text: "x", is_correct: null as unknown as boolean });
    expect(bad.error?.code).toBe("23502");
  });

  it("동기화: 옛 반입(correct_choice + 선지)·관리자 정답 수정이 선지 정답 표시에 반영된다", async () => {
    const q = await oldQuestion(3, 5);
    expect(await correctOrds(q)).toEqual([3]);
    // 관리자가 세션으로 correct_choice 만 바꾼다 (옛 SetEditor 경로)
    expect((await boss.schema("catalog").from("questions").update({ correct_choice: 5 }).eq("id", q)).error).toBeNull();
    expect(await correctOrds(q)).toEqual([5]);
    expect((await boss.schema("catalog").from("questions").update({ correct_choice: null }).eq("id", q)).error).toBeNull();
    expect(await correctOrds(q)).toEqual([]);
  });

  it("동기화는 한 방향: 새 구조(복수 정답)를 쓰고 옛 열을 MA9 값(null)으로 두면 건드리지 않는다", async () => {
    const q = await oldQuestion(2);
    expect((await cat().from("choices").update({ is_correct: true }).eq("question_id", q).in("ord", [1, 3])).error).toBeNull();
    expect((await cat().from("choices").update({ is_correct: false }).eq("question_id", q).eq("ord", 2)).error).toBeNull();
    expect((await cat().from("questions").update({ correct_choice: null }).eq("id", q)).error).toBeNull();
    expect(await correctOrds(q)).toEqual([1, 3]);
    // 옛 열과 같은 값으로 다시 써도(변화 없음) 그대로
    expect((await cat().from("questions").update({ correct_choice: null, prompt: `고친 문항 ${tag}` }).eq("id", q)).error).toBeNull();
    expect(await correctOrds(q)).toEqual([1, 3]);
    // 이 문항은 MA8 대응(옛 열 = 새 구조)을 일부러 벗어나므로 뒤 검사에서 빼려고 지운다
    expect((await cat().from("questions").delete().eq("id", q)).error).toBeNull();
  });

  it("동기화: 옛 풀이 기록(selected_ord 만)이 고른 선지 표에 들어가고, 끼워 읽기로 한 번에 읽힌다", async () => {
    const q = await oldQuestion(1);
    const picked = await oldAttempt(owner, ownerId, q, 2);
    const confusedOnly = await oldAttempt(owner, ownerId, q, null);
    const { data, error } = await owner.schema("learning").from("attempts").select("id, attempt_choices(ord)").in("id", [picked, confusedOnly]);
    expect(error).toBeNull();
    const byId = new Map(data!.map((r) => [r.id, r.attempt_choices.map((c) => c.ord)]));
    expect(byId.get(picked)).toEqual([2]);
    expect(byId.get(confusedOnly)).toEqual([]); // MA5: 헷갈림만은 행 없음
  });

  it("동기화: 옛 exam_answer·제출이 답안 선지와 풀이 선지 표에 반영된다 (복합 외래키 끼워 읽기 포함)", async () => {
    const [q1, q2] = [await oldQuestion(1), await oldQuestion(2)];
    const l = owner.schema("learning");
    const { data: sitting, error } = await l.rpc("exam_start", { p_subject: subject.id, p_title: "모의고사", p_paper_kind: "fixed", p_paper_ref: { set_id: randomUUID() }, p_question_ids: [q1, q2], p_duration_sec: 300 });
    expect(error).toBeNull();
    examSitting = sitting!;
    expect((await l.rpc("exam_answer", { p_sitting: sitting!, p_question: q1, p_ord: 3 })).error).toBeNull();
    expect((await l.rpc("exam_answer", { p_sitting: sitting!, p_question: q1, p_ord: 1 })).error).toBeNull();
    expect((await l.rpc("exam_answer", { p_sitting: sitting!, p_question: q2, p_ord: null as unknown as number, p_confused: true })).error).toBeNull();
    const read = await l.from("exam_answers").select("question_id, exam_answer_choices(ord)").eq("sitting_id", sitting!);
    expect(read.error).toBeNull();
    const ans = new Map(read.data!.map((r) => [r.question_id, r.exam_answer_choices.map((c) => c.ord)]));
    expect(ans.get(q1)).toEqual([1]);
    expect(ans.get(q2)).toEqual([]);
    expect((await l.rpc("exam_submit", { p_sitting: sitting!, p_reason: "manual" })).error).toBeNull();
    const att = await l.from("attempts").select("question_id, selected_ord, attempt_choices(ord)").in("question_id", [q1, q2]);
    expect(att.error).toBeNull();
    for (const a of att.data!) expect(a.attempt_choices.map((c) => c.ord)).toEqual(a.selected_ord === null ? [] : [a.selected_ord]);
    expect(sql(mismatchSql(subject.id)).rows).toEqual(["0"]);
  });

  it("MA6: 고른 선지는 본인 풀이 것만 읽고, 직접 쓰기는 본인도 거부된다. 타인·anon 은 못 읽는다", async () => {
    const q = await oldQuestion(1);
    const mine = await oldAttempt(owner, ownerId, q, 1);
    const ac = (db: Db) => db.schema("learning").from("attempt_choices");
    // 본인: 읽기만. 더하기·고치기·지우기는 권한 없음(쓰기는 조각 6 의 기록 함수로)
    expect((await ac(owner).select("ord").eq("attempt_id", mine)).data).toEqual([{ ord: 1 }]);
    expect((await ac(owner).insert({ attempt_id: mine, ord: 3 })).error?.code).toBe("42501");
    expect((await ac(owner).update({ ord: 2 }).eq("attempt_id", mine)).error?.code).toBe("42501");
    expect((await ac(owner).delete().eq("attempt_id", mine)).error?.code).toBe("42501");
    // 범위 밖 ord 는 표 검사가 막는다(service role 로도)
    expect((await admin.schema("learning").from("attempt_choices").insert({ attempt_id: mine, ord: 11 })).error?.code).toBe("23514");
    // 타인: 안 보이고, 붙이지도 지우지도 못한다
    expect((await ac(other).select("ord").eq("attempt_id", mine)).data).toEqual([]);
    expect((await ac(other).insert({ attempt_id: mine, ord: 2 })).error?.code).toBe("42501");
    expect((await ac(other).delete().eq("attempt_id", mine)).error?.code).toBe("42501");
    expect((await ac(owner).select("ord").eq("attempt_id", mine)).data).toEqual([{ ord: 1 }]);
    // anon: 두 표 모두 읽기·쓰기 권한 없음
    const a = anon().schema("learning");
    expect((await a.from("attempt_choices").select("ord")).error).not.toBeNull();
    expect((await a.from("attempt_choices").insert({ attempt_id: mine, ord: 2 })).error).not.toBeNull();
    expect((await a.from("exam_answer_choices").select("ord")).error).not.toBeNull();
    // 답안 선지: 본인도 직접 쓰지 못하고(함수로만), 타인은 읽지 못한다
    // (앞 테스트가 만든 응시의 답안 선지만 쓴다)
    const { data: rows } = await admin.schema("learning").from("exam_answer_choices").select("sitting_id, question_id").eq("sitting_id", examSitting);
    expect(rows!.length).toBe(1);
    expect((await owner.schema("learning").from("exam_answer_choices").insert({ sitting_id: examSitting, question_id: rows![0].question_id, ord: 2 })).error?.code).toBe("42501");
    expect((await other.schema("learning").from("exam_answer_choices").select("ord").eq("sitting_id", examSitting)).data).toEqual([]);
    expect((await owner.schema("learning").from("exam_answer_choices").select("ord").eq("sitting_id", examSitting)).data).toEqual([{ ord: 1 }]);
  });

  it("MA7: 풀이·응시를 지우면 고른 선지 행도 지워진다", async () => {
    const q = await oldQuestion(1);
    const att = await oldAttempt(owner, ownerId, q, 4);
    expect((await owner.schema("learning").from("attempts").delete().eq("id", att)).error).toBeNull();
    expect((await admin.schema("learning").from("attempt_choices").select("ord").eq("attempt_id", att)).data).toEqual([]);
    const { data: sittings } = await admin.schema("learning").from("exam_sittings").select("id").eq("subject_id", subject.id);
    expect((await admin.schema("learning").from("exam_sittings").delete().eq("subject_id", subject.id)).error).toBeNull();
    expect((await admin.schema("learning").from("exam_answer_choices").select("ord").in("sitting_id", sittings!.map((s) => s.id))).data).toEqual([]);
  });

  it("MA8: 옛 구조로 쌓인 데이터에 롤백 → 확장을 다시 적용하면 새 구조가 옛 열과 같다 (한 트랜잭션, 끝에 되돌림)", () => {
    const strip = (s: string) => s.replace(/^\s*(begin|commit);\s*$/gim, "");
    const down = strip(readFileSync(`supabase/rollback/${MIGRATION}_down.sql`, "utf8"));
    const up = readFileSync(`supabase/migrations/${MIGRATION}.sql`, "utf8");
    const [q1, q2, q3, s1] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const seed = `
      insert into catalog.questions (id, subject_id, set_id, ord, prompt, choice_count, correct_choice) values
        ('${q1}', '${subject.id}', '${setId}', 1, 'a', 4, 2), ('${q2}', '${subject.id}', '${setId}', 2, 'b', 5, 5), ('${q3}', '${subject.id}', '${setId}', 3, 'c', 4, null);
      insert into catalog.choices (question_id, ord, text) select q, o, 't' from (values ('${q1}'::uuid, 4), ('${q2}'::uuid, 5), ('${q3}'::uuid, 4)) v(q, n), generate_series(1, n) o;
      insert into learning.attempts (user_id, question_id, selected_ord, confused) values ('${ownerId}', '${q1}', 2, false), ('${ownerId}', '${q1}', 3, false), ('${ownerId}', '${q2}', null, true);
      insert into learning.exam_sittings (id, user_id, subject_id, title, paper_kind, question_ids, duration_sec, total)
        values ('${s1}', '${ownerId}', '${subject.id}', 't', 'fixed', array['${q1}'::uuid, '${q2}'::uuid], 300, 2);
      insert into learning.exam_answers (sitting_id, question_id, selected_ord, confused) values ('${s1}', '${q1}', 4, false), ('${s1}', '${q2}', null, true);`;
    const counts = `select (select count(*) from catalog.choices c where c.question_id in ('${q1}', '${q2}', '${q3}') and c.is_correct)
      || ',' || (select count(*) from learning.attempt_choices c join learning.attempts a on a.id = c.attempt_id where a.question_id in ('${q1}', '${q2}'))
      || ',' || (select count(*) from learning.exam_answer_choices c where c.sitting_id = '${s1}');`;
    const out = sql(`begin;\n${down}\n${seed}\n${up}\n${mismatchSql(subject.id)}\n${counts}\nrollback;`);
    expect(out.message).toBeNull();
    // 정답 표시 2개(q1·q2), 고른 선지 2개(헷갈림만 풀이 제외), 답안 선지 1개
    expect(out.rows).toEqual(["0", "2,2,1"]);
  });
});
