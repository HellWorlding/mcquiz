import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { attemptRepo } from "@/contexts/learning/infrastructure/supabase/attempt.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

/**
 * 복수 정답 6/12 풀이 기록 (PRD-multi-answer §7-4·§7-5, MA4·MA6·MA9·MA12·MA13·MA16).
 * learning.record_attempt 가 풀이 + 고른 선지를 한 트랜잭션으로 쓰고 선지의 정답 표시로 채점한다. 읽기는 끼워 읽기 한 번.
 */
const MIGRATION = "20261224220147_multi_answer_record_attempt";
type U = Awaited<ReturnType<typeof userDb>>;

describe("복수 정답: 풀이 기록 함수", () => {
  const admin = serviceDb();
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let hidden: Awaited<ReturnType<typeof tempSubject>>;
  let me: U;
  let other: U;
  /** single: 정답 2 · multi: 정답 1·3 · none: 정답 없음 · secret: 읽을 수 없는 제한 과목 문항 */
  const q = { single: "", multi: "", none: "", secret: "" };

  const api = (u: U) => {
    const user: CurrentUser = { id: u.id, email: `${u.id}@test.local`, displayName: null, isAdmin: false, aiLimit: null };
    return makeLearningApi(u.db, user, { catalog: makeCatalogApi(u.db, user) });
  };
  const rows = async (questionId: string) => {
    const r = await admin.schema("learning").from("attempts").select("selected_ord, is_correct, confused, attempt_choices(ord)").eq("user_id", me.id).eq("question_id", questionId).order("created_at");
    if (r.error) throw r.error;
    return r.data.map((a) => ({ selected: a.selected_ord, correct: a.is_correct, ords: a.attempt_choices.map((c) => c.ord).sort() }));
  };
  /** 문항 + 선지 4개(정답 = correct). fields 로 개념 확인 문항(kind·lesson_id)도 만든다 */
  const insertQuestion = async (fields: { subject_id: string; set_id?: string; kind?: string; lesson_id?: string | null }, label: string, correct: number[]) => {
    const ins = await admin.schema("catalog").from("questions").insert({ ...fields, ord: 1, prompt: `지어낸 문항 ${label} ${tag}`, correct_choice: correct.length === 1 ? correct[0] : null }).select("id").single();
    if (ins.error) throw ins.error;
    const ch = await admin.schema("catalog").from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: ins.data.id, ord, text: `선지 ${ord}`, is_correct: correct.includes(ord) })));
    if (ch.error) throw ch.error;
    return ins.data.id;
  };
  const addQuestion = async (subjectId: string, key: keyof typeof q, correct: number[]) => {
    const set = (await admin.schema("catalog").from("question_sets").insert({ subject_id: subjectId, title: `세트 ${key}` }).select("id").single()).data!;
    q[key] = await insertQuestion({ subject_id: subjectId, set_id: set.id }, key, correct);
  };

  beforeAll(async () => {
    subject = await tempSubject("public");
    hidden = await tempSubject("restricted");
    me = await userDb(`ma-record-${tag}@example.com`);
    other = await userDb(`ma-record-other-${tag}@example.com`);
    await addQuestion(subject.id, "single", [2]);
    await addQuestion(subject.id, "multi", [1, 3]);
    await addQuestion(subject.id, "none", []);
    await addQuestion(hidden.id, "secret", [1]);
  });
  afterAll(async () => {
    await subject?.cleanup();
    await hidden?.cleanup();
  });

  it("복수 정답 채점(MA12·MA13): 집합이 같을 때만 정답, 옛 열은 MA9 값, 커밋 뒤 동기화 트리거가 고른 선지를 바꾸지 않는다", async () => {
    const a = api(me);
    for (const [questionId, selectedOrds, confused] of [[q.multi, [3, 1], false], [q.multi, [1], false], [q.multi, [], true], [q.none, [2, 4], false]] as const) {
      expect((await a.recordAttempt({ questionId, selectedOrds: [...selectedOrds], confused })).ok).toBe(true);
    }
    expect(await rows(q.multi)).toEqual([
      { selected: null, correct: true, ords: [1, 3] },
      { selected: 1, correct: false, ords: [1] },
      { selected: null, correct: null, ords: [] },
    ]);
    expect(await rows(q.none)).toEqual([{ selected: null, correct: null, ords: [2, 4] }]);
  });

  it("MA16: 서버 채점은 클라이언트가 보낸 정오를 무시한다", async () => {
    const r = await api(me).recordAttempt({ questionId: q.single, selectedOrds: [4], confused: false, isCorrect: true } as never);
    expect(r.ok).toBe(true);
    expect((await rows(q.single)).at(-1)).toEqual({ selected: 4, correct: false, ords: [4] });
    // 함수에는 정오 인자가 없다
    const forged = await me.db.schema("learning").rpc("record_attempt", { p_question: q.single, p_ords: [4], p_is_correct: true } as never);
    expect(forged.error).not.toBeNull();
  });

  it("MA4: 검사에 걸리면 아무것도 쓰지 않는다 (검사가 insert 앞이고, 함수 한 번 = 한 트랜잭션이라 뒤에서 실패해도 함께 되돌려진다)", async () => {
    const before = (await rows(q.single)).length;
    for (const p_ords of [[2, 7], [11], [0]]) {
      const r = await me.db.schema("learning").rpc("record_attempt", { p_question: q.single, p_ords });
      expect(r.error?.message).toBe("invalid_choice");
    }
    expect((await api(me).recordAttempt({ questionId: q.single, selectedOrds: [2, 5], confused: false })).ok).toBe(false);
    expect(await rows(q.single)).toHaveLength(before);
  });

  it("문항 읽기 권한: 읽을 수 없는 문항은 기록하지 못하고, anon 은 함수를 부를 수 없다", async () => {
    const r = await me.db.schema("learning").rpc("record_attempt", { p_question: q.secret, p_ords: [1] });
    expect(r.error?.message).toBe("question_not_found");
    expect(await rows(q.secret)).toEqual([]);
    const anon = (await import("@supabase/supabase-js")).createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await anon.schema("learning").rpc("record_attempt", { p_question: q.single, p_ords: [2] })).error).not.toBeNull();
  });

  it("문항 읽기 권한 가지: 정책과 같은 결과 (거부는 question_not_found, 행 0건)", async () => {
    const cat = admin.schema("catalog");
    const unit = async (t: string) => (await cat.from("units").insert({ subject_id: subject.id, title: `${t} ${tag}` }).select("id").single()).data!.id;
    const lesson = async (status: string) => (await admin.schema("curriculum").from("lessons").insert({ subject_id: subject.id, unit_id: await unit(status), title: `레슨 ${status} ${tag}`, status }).select("id").single()).data!.id;
    const draftCheck = await insertQuestion({ subject_id: subject.id, kind: "check", lesson_id: await lesson("draft") }, "draft-check", [1]);
    const publishedCheck = await insertQuestion({ subject_id: subject.id, kind: "check", lesson_id: await lesson("published") }, "published-check", [1]);
    const orphanCheck = await insertQuestion({ subject_id: subject.id, kind: "check", lesson_id: null }, "orphan-check", [1]);
    const personal = await cat.from("subjects").insert({ name: `__test_ma_personal_${tag}`, visibility: "personal", owner_id: other.id }).select("id").single();
    if (personal.error) throw personal.error;
    const pset = (await cat.from("question_sets").insert({ subject_id: personal.data.id, title: "개인" }).select("id").single()).data!;
    const personalQ = await insertQuestion({ subject_id: personal.data.id, set_id: pset.id }, "personal", [1]);
    const member = await userDb(`ma-record-member-${tag}@example.com`);
    const boss = await userDb(`ma-record-admin-${tag}@example.com`, undefined, { admin: true });
    try {
      const call = async (u: U, p_question: string) => {
        const r = await u.db.schema("learning").rpc("record_attempt", { p_question, p_ords: [1] });
        const n = (await admin.schema("learning").from("attempts").select("id", { count: "exact", head: true }).eq("user_id", u.id).eq("question_id", p_question)).count;
        return r.error ? `${r.error.message}:${n}` : `ok:${n}`;
      };
      expect(await call(me, personalQ)).toBe("question_not_found:0"); // 남의 개인 과목
      expect(await call(boss, personalQ)).toBe("question_not_found:0"); // 관리자도 남의 개인 과목은 못 읽는다
      expect(await call(other, personalQ)).toBe("ok:1"); // 주인은 통과
      expect(await call(me, draftCheck)).toBe("question_not_found:0"); // 공개 과목 비공개 레슨의 개념 확인(비편집자)
      expect(await call(me, orphanCheck)).toBe("question_not_found:0"); // 레슨에서 떨어진 개념 확인(비편집자)
      expect(await call(me, publishedCheck)).toBe("ok:1"); // 게시 레슨의 개념 확인
      expect(await call(boss, draftCheck)).toBe("ok:1"); // 편집자(관리자)는 비공개 레슨도
      await admin.schema("access").from("subject_members").insert({ subject_id: hidden.id, user_id: member.id });
      expect(await call(member, q.secret)).toBe("ok:1"); // 제한 과목 멤버
      await admin.schema("access").from("subject_members").delete().eq("subject_id", hidden.id).eq("user_id", member.id);
      expect(await call(member, q.secret)).toBe("question_not_found:1"); // 멤버 해제 뒤
    } finally {
      await cat.from("subjects").delete().eq("id", personal.data.id);
    }
  });

  it("직접 갱신은 confused 만: 내 풀이의 정오·고른 번호를 바꾸지 못한다 (MA16·MA4)", async () => {
    const mine = (await admin.schema("learning").from("attempts").select("id").eq("user_id", me.id).eq("question_id", q.single).limit(1).single()).data!.id;
    expect((await me.db.schema("learning").from("attempts").update({ is_correct: true }).eq("id", mine)).error).not.toBeNull();
    expect((await me.db.schema("learning").from("attempts").update({ selected_ord: 7 }).eq("id", mine)).error).not.toBeNull();
    expect((await me.db.schema("learning").from("attempts").update({ confused: true }).eq("id", mine)).error).toBeNull();
    const row = (await admin.schema("learning").from("attempts").select("selected_ord, is_correct, confused, attempt_choices(ord)").eq("id", mine).single()).data!;
    expect(row).toEqual({ selected_ord: 4, is_correct: false, confused: true, attempt_choices: [{ ord: 4 }] });
  });

  it("MA6: 남의 풀이에도, 내 풀이에도 고른 선지를 직접 붙일 수 없다 (기록 함수로만)", async () => {
    const mine = (await admin.schema("learning").from("attempts").select("id").eq("user_id", me.id).eq("question_id", q.single).limit(1).single()).data!.id;
    const theirs = await other.db.schema("learning").from("attempt_choices").insert({ attempt_id: mine, ord: 1 });
    expect(theirs.error).not.toBeNull();
    const own = await me.db.schema("learning").from("attempt_choices").insert({ attempt_id: mine, ord: 1 });
    expect(own.error).not.toBeNull();
    expect((await admin.schema("learning").from("attempt_choices").select("ord").eq("attempt_id", mine)).data).toEqual([{ ord: 4 }]);
  });

  it("§7-4: listForQuestions 가 고른 선지를 끼워 읽는다 (남의 풀이는 보이지 않는다)", async () => {
    expect((await api(other).recordAttempt({ questionId: q.multi, selectedOrds: [2], confused: false })).ok).toBe(true);
    const list = await attemptRepo(me.db).listForQuestions(me.id, [q.multi]);
    expect(list.map((x) => [x.selectedOrds, x.isCorrect])).toEqual([[[1, 3], true], [[1], false], [[], null]]);
  });

  it("unit_progress: 진행 문서의 새 모양(selectedOrds)과 옛 모양(selectedOrd)을 모두 답함으로 센다 · 롤백 왕복", async () => {
    const answers = { [q.single]: { selectedOrd: 2 }, [q.multi]: { selectedOrds: [1, 3] }, [q.none]: { selectedOrds: [], confused: true } };
    const ses = await admin.schema("learning").from("quiz_sessions").insert({ user_id: me.id, subject_id: subject.id, question_ids: [q.single, q.multi, q.none], answers }).select("id").single();
    if (ses.error) throw ses.error;
    const r = await me.db.schema("learning").rpc("unit_progress", { p_subject: subject.id });
    expect(r.data).toEqual([{ session_id: ses.data.id, unit_id: null, covered: 3, answered: 2 }]);

    // 롤백 → 재적용을 한 트랜잭션에서 돌리고 끝에 되돌린다. 옛 정의는 새 모양을 못 읽고(답함 1), 함수도 없다
    const strip = (s: string) => s.replace(/^\s*(begin|commit);\s*$/gim, "");
    const down = strip(readFileSync(`supabase/rollback/${MIGRATION}_down.sql`, "utf8"));
    const up = readFileSync(`supabase/migrations/${MIGRATION}.sql`, "utf8");
    const probe = `set role service_role; select (select answered from learning.unit_progress('${subject.id}', '${me.id}')) || ':' || (to_regprocedure('learning.record_attempt(uuid,int[],boolean,int)') is not null); reset role;`;
    const out = sql(`begin;\n${probe}\n${down}\n${probe}\n${up}\n${probe}\nrollback;`, me.id, "service_role");
    expect(out.message).toBeNull();
    expect(out.rows).toEqual(["2:true", "1:false", "2:true"]);
    // 재적용 뒤 권한도 그대로: anon 은 못 부른다
    expect(sql(`select has_function_privilege('anon', 'learning.record_attempt(uuid,int[],boolean,int)', 'execute') || ':' || has_function_privilege('authenticated', 'learning.record_attempt(uuid,int[],boolean,int)', 'execute');`).rows).toEqual(["false:true"]);
  });
});
