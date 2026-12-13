import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { collectionRepo } from "@/contexts/catalog/infrastructure/supabase/collection.repo";
import { questionRepo } from "@/contexts/catalog/infrastructure/supabase/question.repo";
import { lessonProgressRepo } from "@/contexts/learning/infrastructure/supabase/lesson-progress.repo";
import { statsReadModel } from "@/contexts/learning/infrastructure/supabase/stats.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 개념 확인 문항 (questions.kind = 'check') — PRD-learning-modes 2절 포함·제외 표.
 * 과목 하나에 단원 1, 보통 문항 2(세트), 게시 레슨의 확인 문항 2, 초안 레슨의 확인 문항 1 을 두고
 * 문항 표를 읽는 함수마다 확인 문항이 들어가는지·빠지는지 본다. 이름·문장은 전부 지어낸 것이다.
 */
type Client = SupabaseClient<Database>;
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const envelope = (payload: unknown) => Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
const choices4 = [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지 ${o}` }));

describe("개념 확인 문항 구분", () => {
  const cleanups: (() => Promise<void>)[] = [];
  let subject: string;
  let unit: string;
  let setId: string;
  let lesson: string;
  let draftLesson: string;
  let n1: string, n2: string, c1: string, c2: string, cDraft: string;
  let user: Client;
  let userId: string;
  let boss: Client;

  const cat = () => admin.schema("catalog");
  const insertQ = (row: Database["catalog"]["Tables"]["questions"]["Insert"]) => cat().from("questions").insert(row).select("id").single();
  const mustQ = async (row: Database["catalog"]["Tables"]["questions"]["Insert"]) => {
    const { data, error } = await insertQ(row);
    if (error) throw error;
    return data.id;
  };

  beforeAll(async () => {
    const s = await tempSubject("public");
    cleanups.push(s.cleanup);
    subject = s.id;
    const u = await cat().from("units").insert([{ subject_id: subject, title: `확인 단원 ${tag}` }, { subject_id: subject, title: `초안 단원 ${tag}` }]).select("id");
    if (u.error) throw u.error;
    unit = u.data[0].id;
    const st = await cat().from("question_sets").insert({ subject_id: subject, title: `확인 세트 ${tag}` }).select("id").single();
    if (st.error) throw st.error;
    setId = st.data.id;
    const ls = await admin.schema("curriculum").from("lessons").insert([
      { subject_id: subject, unit_id: unit, title: `확인 레슨 ${tag}`, body_md: "본문", status: "published" },
      { subject_id: subject, unit_id: u.data[1].id, title: `확인 초안 ${tag}`, body_md: "초안", status: "draft" },
    ]).select("id, status");
    if (ls.error) throw ls.error;
    lesson = ls.data.find((l) => l.status === "published")!.id;
    draftLesson = ls.data.find((l) => l.status === "draft")!.id;

    n1 = await mustQ({ subject_id: subject, set_id: setId, unit_id: unit, ord: 1, prompt: `보통 하나 ${tag}`, correct_choice: 1 });
    n2 = await mustQ({ subject_id: subject, set_id: setId, unit_id: unit, ord: 2, prompt: `보통 둘 ${tag}`, correct_choice: 1 });
    c1 = await mustQ({ subject_id: subject, kind: "check", lesson_id: lesson, unit_id: unit, ord: 1, prompt: `확인 하나 ${tag}`, correct_choice: 1 });
    c2 = await mustQ({ subject_id: subject, kind: "check", lesson_id: lesson, unit_id: unit, ord: 2, prompt: `확인 둘 ${tag}`, correct_choice: 1 });
    cDraft = await mustQ({ subject_id: subject, kind: "check", lesson_id: draftLesson, unit_id: unit, ord: 1, prompt: `초안 확인 ${tag}`, correct_choice: 1 });
    for (const q of [n1, n2, c1, c2, cDraft]) {
      const { error } = await cat().from("choices").insert(choices4.map((c) => ({ question_id: q, ...c })));
      if (error) throw error;
    }

    const me = await userDb(`check-user-${tag}@test.local`);
    user = me.db;
    userId = me.id;
    boss = (await userDb(`check-admin-${tag}@test.local`, undefined, { admin: true })).db;

    // 풀이: 보통 하나 맞음, 확인 하나 틀림, 확인 둘 맞음. 저장: 확인 둘
    const at = await admin.schema("learning").from("attempts").insert([
      { user_id: userId, question_id: n1, selected_ord: 1, is_correct: true },
      { user_id: userId, question_id: c1, selected_ord: 2, is_correct: false },
      { user_id: userId, question_id: c2, selected_ord: 1, is_correct: true },
    ]);
    if (at.error) throw at.error;
    const mk = await admin.schema("learning").from("marks").insert({ user_id: userId, question_id: c2, kind: "saved" });
    if (mk.error) throw mk.error;
  });
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  describe("제약", () => {
    it("보통 문항은 세트가 있어야 하고 레슨에 붙을 수 없다", async () => {
      expect((await insertQ({ subject_id: subject, prompt: "세트 없음", ord: 9 })).error?.message).toContain("questions_kind_shape_check");
      expect((await insertQ({ subject_id: subject, set_id: setId, lesson_id: lesson, prompt: "레슨에 붙은 보통", ord: 9 })).error?.message).toContain("questions_kind_shape_check");
    });
    it("확인 문항은 세트에 넣을 수 없다", async () => {
      expect((await insertQ({ subject_id: subject, kind: "check", set_id: setId, lesson_id: lesson, prompt: "세트에 든 확인", ord: 9 })).error?.message).toContain("questions_kind_shape_check");
      expect((await cat().from("questions").update({ set_id: setId }).eq("id", c1)).error?.message).toContain("questions_kind_shape_check");
    });
    it("kind 는 두 값만, 만든 뒤에는 못 바꾼다", async () => {
      expect((await insertQ({ subject_id: subject, kind: "quiz", set_id: setId, prompt: "모르는 구분", ord: 9 })).error?.message).toContain("questions_kind_check");
      expect((await cat().from("questions").update({ kind: "check", set_id: null }).eq("id", n2)).error?.message).toContain("question_kind_immutable");
      expect((await cat().from("questions").update({ kind: "normal", set_id: setId, lesson_id: null }).eq("id", c1)).error?.message).toContain("question_kind_immutable");
    });
    it("다른 과목의 레슨에는 붙일 수 없다", async () => {
      const other = await tempSubject("public");
      try {
        const r = await insertQ({ subject_id: other.id, kind: "check", lesson_id: lesson, prompt: "남의 레슨", ord: 1 });
        expect(r.error?.message).toContain("questions_lesson_fk");
        // update 로 과목만 옮기는 우회도 막힌다
        expect((await cat().from("questions").update({ subject_id: other.id }).eq("id", c1)).error?.message).toContain("questions_lesson_fk");
      } finally {
        await other.cleanup();
      }
    });
    it("레슨을 지우면 확인 문항은 남고 레슨에서만 떨어진다 (풀이 기록 보존)", async () => {
      const u = await cat().from("units").insert({ subject_id: subject, title: `지울 단원 ${tag}` }).select("id").single();
      const l = await admin.schema("curriculum").from("lessons").insert({ subject_id: subject, unit_id: u.data!.id, title: `지울 레슨 ${tag}`, status: "published" }).select("id").single();
      if (l.error) throw l.error;
      const q = await mustQ({ subject_id: subject, kind: "check", lesson_id: l.data.id, ord: 1, prompt: `떨어질 확인 ${tag}` });
      expect((await admin.schema("curriculum").from("lessons").delete().eq("id", l.data.id)).error).toBeNull();
      const { data } = await cat().from("questions").select("kind, lesson_id, subject_id").eq("id", q).single();
      expect(data).toEqual({ kind: "check", lesson_id: null, subject_id: subject });
      await cat().from("questions").delete().eq("id", q);
    });
  });

  describe("읽기 권한", () => {
    it("초안 레슨의 확인 문항과 선지는 일반 사용자에게 안 보이고 관리자에게는 보인다", async () => {
      const mine = await user.schema("catalog").from("questions").select("id").eq("subject_id", subject);
      expect(mine.error).toBeNull();
      expect(mine.data!.map((r) => r.id).sort()).toEqual([n1, n2, c1, c2].sort());
      expect((await user.schema("catalog").from("choices").select("question_id").eq("question_id", cDraft)).data).toEqual([]);
      const all = await boss.schema("catalog").from("questions").select("id").eq("subject_id", subject);
      expect(all.data!.map((r) => r.id)).toContain(cDraft);
      expect((await boss.schema("catalog").from("choices").select("ord").eq("question_id", cDraft)).data).toHaveLength(4);
    });
    it("레슨별 조회(idsInLesson): 번호순으로, 초안 레슨은 학습자에게 빈 목록·관리자에게는 보인다", async () => {
      expect(await questionRepo(user).idsInLesson(lesson)).toEqual([c1, c2]);
      expect(await questionRepo(user).idsInLesson(draftLesson)).toEqual([]);
      expect(await questionRepo(boss).idsInLesson(draftLesson)).toEqual([cDraft]);
      expect(await questionRepo(anon()).idsInLesson(lesson)).toEqual([]);
    });
    it("최근에 읽은 레슨(latest): 본인 기록 중 가장 나중 것", async () => {
      const repo = lessonProgressRepo(user);
      expect(await repo.latest(userId)).toBeNull();
      await repo.recordPage(lesson, 1, 1);
      expect(await repo.latest(userId)).toMatchObject({ lessonId: lesson, subjectId: subject });
    });
    it("anon 에게는 공개 과목이라도 확인 문항이 보이지 않는다", async () => {
      const { data, error } = await anon().schema("catalog").from("questions").select("id, kind").eq("subject_id", subject);
      expect(error).toBeNull();
      expect(data!.map((r) => r.id).sort()).toEqual([n1, n2].sort());
      expect((await anon().schema("catalog").from("choices").select("question_id").in("question_id", [c1, cDraft])).data).toEqual([]);
    });
    it("일반 사용자는 kind·lesson_id 를 쓸 수 없다 (쓰기 정책은 그대로)", async () => {
      const r = await user.schema("catalog").from("questions").insert({ subject_id: subject, kind: "check", lesson_id: lesson, prompt: "몰래", ord: 9 });
      expect(r.error).not.toBeNull();
    });
  });

  describe("제외: 회독·단원 문항 수·진행률·안 푼 문항·모드 개수", () => {
    it("catalog.question_counts_by_unit — 보통 문항만 센다", async () => {
      const { data, error } = await user.schema("catalog").rpc("question_counts_by_unit", { p_subject: subject });
      expect(error).toBeNull();
      expect(data).toEqual([{ unit_id: unit, n: 2 }]);
    });
    it("learning.unit_round_scores — 확인 문항 풀이는 회독에 안 잡힌다", async () => {
      const { data, error } = await user.schema("learning").rpc("unit_round_scores", { p_subject: subject });
      expect(error).toBeNull();
      expect(data).toEqual([{ unit_id: unit, round_no: 1, n: 1, n_correct: 1 }]);
    });
    it("learning.unit_attempt_counts — 분모는 보통 문항 2", async () => {
      const { data, error } = await user.schema("learning").rpc("unit_attempt_counts", { p_subject: subject });
      expect(error).toBeNull();
      expect([...data!].sort((a, b) => a.attempts - b.attempts)).toEqual([
        { unit_id: unit, attempts: 0, n: 1, n_correct: 0 },
        { unit_id: unit, attempts: 1, n: 1, n_correct: 1 },
      ]);
    });
    it("learning.unsolved_questions — 안 푼 보통 문항만", async () => {
      const { data, error } = await user.schema("learning").rpc("unsolved_questions", { p_subject: subject });
      expect(error).toBeNull();
      expect(data!.map((r) => r.id)).toEqual([n2]);
    });
    it("learning.unit_progress — 진행 중 세션에 확인 문항이 섞여도 보통 문항만 센다", async () => {
      const s = await admin.schema("learning").from("quiz_sessions").insert({ user_id: userId, subject_id: subject, question_ids: [n1, c1, n2], answers: { [n1]: { selectedOrd: 1 }, [c1]: { selectedOrd: 2 } } }).select("id").single();
      if (s.error) throw s.error;
      const { data, error } = await user.schema("learning").rpc("unit_progress", { p_subject: subject });
      expect(error).toBeNull();
      expect(data).toEqual([{ session_id: s.data.id, unit_id: unit, covered: 2, answered: 1 }]);
      await admin.schema("learning").from("quiz_sessions").delete().eq("id", s.data.id);
    });
    it("catalog.mode_overview · guest_mode_overview — 문제 풀기 개수는 보통 문항 2", async () => {
      const mine = await user.schema("catalog").rpc("mode_overview");
      expect(mine.error).toBeNull();
      expect(mine.data!.find((r) => r.subject_id === subject && r.mode === "practice")?.content_count).toBe(2);
      const guest = await anon().schema("catalog").rpc("guest_mode_overview");
      expect(guest.error).toBeNull();
      expect(guest.data!.find((r) => r.subject_id === subject && r.mode === "practice")?.content_count).toBe(2);
    });
  });

  describe("포함: 통계·저장함", () => {
    it("learning.question_stats — 확인 문항도 나오고 kind 로 구분된다 (세트 없음)", async () => {
      const { data, error } = await user.schema("learning").rpc("question_stats", { p_subject: subject });
      expect(error).toBeNull();
      const by = new Map(data!.map((r) => [r.question_id, r]));
      expect([...by.keys()].sort()).toEqual([n1, c1, c2].sort());
      expect(by.get(n1)).toMatchObject({ kind: "normal", set_id: setId, attempt_count: 1, wrong_count: 0 });
      expect(by.get(c1)).toMatchObject({ kind: "check", set_id: null, attempt_count: 1, wrong_count: 1, wrong_after: true });
      expect(by.get(c2)).toMatchObject({ kind: "check", set_id: null, saved: true });
      // 리포지토리 매핑
      const stats = await statsReadModel(user).questionStats(subject);
      expect(stats.find((x) => x.questionId === c1)).toMatchObject({ kind: "check", setId: null });
      expect(stats.find((x) => x.questionId === n1)).toMatchObject({ kind: "normal", setId });
    });
    it("learning.subject_activity — 확인 문항 풀이·저장도 센다", async () => {
      const { data, error } = await user.schema("learning").rpc("subject_activity");
      expect(error).toBeNull();
      // 풀이 3(보통 1 + 확인 2), 약한 것 = 틀린 확인 1 + 저장한 확인 1
      expect(data!.find((r) => r.subject_id === subject)).toMatchObject({ attempt_count: 3, weak_count: 2 });
    });
  });

  describe("모의고사", () => {
    const start = (ids: string[], ref: string) =>
      user.schema("learning").rpc("exam_start", { p_subject: subject, p_title: "모의고사", p_paper_kind: "drawn", p_paper_ref: { ref }, p_question_ids: ids, p_duration_sec: 300 });
    it("learning.exam_start — 확인 문항이 든 시험지는 거부, 보통 문항만이면 시작", async () => {
      const bad = await start([n1, c1], `bad-${tag}`);
      expect(bad.error?.code).toBe("22023");
      expect(bad.error?.message).toContain("개념 확인");
      expect((await admin.schema("learning").from("exam_sittings").select("id").eq("user_id", userId).eq("subject_id", subject)).data).toEqual([]);
      const good = await start([n1, n2], `good-${tag}`);
      expect(good.error).toBeNull();
      await admin.schema("learning").from("exam_sittings").delete().eq("id", good.data as string);
    });
    it("세트로 읽는 고정 시험지에는 확인 문항이 없다", async () => {
      expect(await questionRepo(user).idsBySet(setId)).toEqual([n1, n2]);
      const { data } = await user.schema("catalog").from("question_sets").select("id, questions(count)").eq("subject_id", subject);
      expect(data).toEqual([{ id: setId, questions: [{ count: 2 }] }]);
    });
  });

  describe("문항 반입·개인 문항", () => {
    const row = (prompt: string) => ({ prompt, ord: 7, correct_choice: 1, choices: choices4 });
    it("catalog.apply_import — 새 문항은 항상 normal, 확인 문항은 덮어쓰지 못한다", async () => {
      const ins = await boss.schema("catalog").rpc("apply_import", { p_payload: envelope({ subject_id: subject, set: { id: setId }, inserts: [{ ...row(`반입 문항 ${tag}`), kind: "check", lesson_id: lesson }], updates: [] }) });
      expect(ins.error).toBeNull();
      const { data: added } = await cat().from("questions").select("id, kind, lesson_id, set_id").eq("subject_id", subject).eq("prompt", `반입 문항 ${tag}`).single();
      expect(added).toMatchObject({ kind: "normal", lesson_id: null, set_id: setId });
      await cat().from("questions").delete().eq("id", added!.id);

      const upd = await boss.schema("catalog").rpc("apply_import", { p_payload: envelope({ subject_id: subject, set: { id: null, title: "t" }, inserts: [], updates: [{ ...row(`덮어쓴 확인 ${tag}`), id: c1 }] }) });
      expect(upd.error?.message).toContain("찾을 수 없습니다");
      expect((await cat().from("questions").select("prompt").eq("id", c1).single()).data).toEqual({ prompt: `확인 하나 ${tag}` });
    });
    it("문항 반입의 중복 찾기(findByPrompts)·예시 문항(sampleOf)은 보통 문항만 본다", async () => {
      const repo = questionRepo(boss);
      expect((await repo.findByPrompts(subject, [`확인 하나 ${tag}`, `보통 하나 ${tag}`])).map((r) => r.id)).toEqual([n1]);
      expect((await repo.sampleOf(subject))?.kind).toBe("normal");
    });
    it("catalog.add_personal_questions — 확인 문항은 변형 원본이 될 수 없고, 개인 문항은 normal 로 생긴다", async () => {
      const r0 = await user.schema("catalog").rpc("ensure_personal_subject", { p_base: subject });
      if (r0.error) throw r0.error;
      const personal = r0.data as string;
      cleanups.push(async () => void (await cat().from("subjects").delete().eq("id", personal)));
      const item = (prompt: string, parent: string | null) => ({ prompt, choices: [1, 2, 3, 4].map((k) => ({ text: `선지 ${k}`, explanation: null })), correct: 2, explanation: "해설", hint: null, difficulty: 2, tags: [], format: "markdown", parent_question_id: parent, evidence_chunk_ids: [] });
      const r = await user.schema("catalog").rpc("add_personal_questions", { p_subject: personal, p_set_title: "변형", p_unit_path: [], p_items: [item(`확인에서 딴 변형 ${tag}`, c1), item(`보통에서 딴 변형 ${tag}`, n1), item(`확인 하나 ${tag}`, null)] as never });
      expect(r.error).toBeNull();
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string; field?: string }[] };
      expect(d.skipped).toEqual([{ index: 0, reason: "invalid", field: "parent_question_id" }]);
      const { data: made } = await cat().from("questions").select("kind, parent_question_id").in("id", d.inserted).order("ord");
      expect(made).toEqual([{ kind: "normal", parent_question_id: n1 }, { kind: "normal", parent_question_id: null }]);

      // 개인 과목의 (레슨에서 떨어진) 확인 문항: 중복 판정에 안 걸리고, 기록 없는 문항 지우기로도 안 지워진다
      const pc = await mustQ({ subject_id: personal, kind: "check", ord: 1, prompt: `개인 확인 ${tag}` });
      const dup = await user.schema("catalog").rpc("add_personal_questions", { p_subject: personal, p_set_title: "변형", p_unit_path: [], p_items: [item(`개인 확인 ${tag}`, null)] as never });
      expect((dup.data as { inserted: string[] }).inserted).toHaveLength(1);
      const del = await user.schema("catalog").rpc("delete_unrecorded_questions", { p_question_ids: [pc, d.inserted[0]] });
      expect(del.error).toBeNull();
      expect(del.data).toBe(1);
      expect((await cat().from("questions").select("id").eq("id", pc)).data).toHaveLength(1);
    });
  });

  describe("문제 풀기 조립 (리포지토리): 기본 제외, includeCheck 로만 포함", () => {
    it("과목·단원 범위와 글자 검색", async () => {
      const repo = questionRepo(user);
      expect(await repo.idsInSubject(subject)).toEqual([n1, n2]);
      expect((await repo.idsInSubject(subject, true)).sort()).toEqual([n1, n2, c1, c2].sort());
      expect((await repo.idsInUnits(subject, [unit])).map((r) => r.id)).toEqual([n1, n2]);
      expect((await repo.idsInUnits(subject, [unit], true)).map((r) => r.id).sort()).toEqual([n1, n2, c1, c2].sort());
      expect(await repo.search(subject, `확인 하나 ${tag}`, 10)).toEqual([]);
      expect((await repo.search(subject, `확인 하나 ${tag}`, 10, true)).map((r) => r.id)).toEqual([c1]);
      const [q] = await repo.byIds([c1]);
      expect(q).toMatchObject({ kind: "check", lessonId: lesson, setId: null });
    });
    it("묶음에 담긴 확인 문항", async () => {
      const col = await user.schema("catalog").from("collections").insert({ subject_id: subject, title: `확인 묶음 ${tag}`, created_by: userId }).select("id").single();
      if (col.error) throw col.error;
      const add = await user.schema("catalog").from("collection_items").insert([{ collection_id: col.data.id, question_id: n1 }, { collection_id: col.data.id, question_id: c1 }]);
      expect(add.error).toBeNull();
      const repo = collectionRepo(user);
      expect(await repo.itemIds([col.data.id])).toEqual([n1]);
      expect((await repo.itemIds([col.data.id], true)).sort()).toEqual([n1, c1].sort());
    });
  });
});
