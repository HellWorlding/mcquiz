import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { lessonProgressRepo } from "@/contexts/learning/infrastructure/supabase/lesson-progress.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 레슨 진도·수료 (학습 모드 9/19) — PRD-learning-modes 6절. 이름·문장은 전부 지어낸 것이다.
 * 수료 세 경로(전부 정답 / 5바퀴 / 읽기만)와, 클라이언트가 횟수·완료를 직접 쓰려는 시도의 거부를 본다.
 */
type Client = SupabaseClient<Database>;
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const choices4 = [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지 ${o}` }));

describe("레슨 진도와 수료", () => {
  const cleanups: (() => Promise<void>)[] = [];
  let subject: string;
  let hiddenSubject: string;
  let unit: string;
  let me: { db: Client; id: string };
  let other: { db: Client; id: string };
  let boss: Client;
  let outsider: Client;
  const L: Record<"read" | "readOne" | "all" | "five" | "draft" | "draftRead" | "hidden" | "none", string> = {} as never;
  const Q: Record<"all1" | "all2" | "five1" | "five2" | "draft1" | "hidden1", string> = {} as never;

  const lp = (c: Client) => c.schema("learning");
  const page = (c: Client, lesson: string, p: number, n: number) => lp(c).rpc("record_lesson_page", { p_lesson: lesson, p_page: p, p_page_count: n });
  const finish = (c: Client, lesson: string) => lp(c).rpc("finish_check_round", { p_lesson: lesson });
  const attempt = async (userId: string, question: string, selected: number | null, correct: boolean | null) => {
    const { error } = await lp(admin).from("attempts").insert({ user_id: userId, question_id: question, selected_ord: selected, is_correct: correct });
    if (error) throw error;
  };
  const row = async (userId: string, lesson: string) => (await lp(admin).from("lesson_progress").select("*").eq("user_id", userId).eq("lesson_id", lesson).maybeSingle()).data;

  beforeAll(async () => {
    const s = await tempSubject("public");
    const h = await tempSubject("restricted");
    cleanups.push(s.cleanup, h.cleanup);
    subject = s.id;
    hiddenSubject = h.id;
    const u = await admin.schema("catalog").from("units").insert({ subject_id: subject, title: `진도 단원 ${tag}` }).select("id").single();
    if (u.error) throw u.error;
    unit = u.data.id;
    // 단원×트랙 고유 키 때문에 레슨마다 단원이 따로 필요하다
    const mkUnit = async (sid: string, i: number) => {
      const r = await admin.schema("catalog").from("units").insert({ subject_id: sid, title: `단원 ${i} ${tag}` }).select("id").single();
      if (r.error) throw r.error;
      return r.data.id;
    };
    const specs: [keyof typeof L, string, "draft" | "published"][] = [
      ["read", subject, "published"], ["readOne", subject, "published"], ["all", subject, "published"], ["five", subject, "published"],
      ["draft", subject, "draft"], ["draftRead", subject, "draft"], ["hidden", hiddenSubject, "published"], ["none", subject, "published"],
    ];
    for (const [i, [name, sid, status]] of specs.entries()) {
      const r = await admin.schema("curriculum").from("lessons").insert({ subject_id: sid, unit_id: await mkUnit(sid, i), title: `레슨 ${name} ${tag}`, body_md: "본문", status }).select("id").single();
      if (r.error) throw r.error;
      L[name] = r.data.id;
    }
    const mkCheck = async (key: keyof typeof Q, sid: string, lesson: string, ord: number) => {
      const r = await admin.schema("catalog").from("questions").insert({ subject_id: sid, kind: "check", lesson_id: lesson, ord, prompt: `확인 ${key} ${tag}`, correct_choice: 1 }).select("id").single();
      if (r.error) throw r.error;
      const c = await admin.schema("catalog").from("choices").insert(choices4.map((x) => ({ question_id: r.data.id, ...x })));
      if (c.error) throw c.error;
      Q[key] = r.data.id;
    };
    await mkCheck("all1", subject, L.all, 1);
    await mkCheck("all2", subject, L.all, 2);
    await mkCheck("five1", subject, L.five, 1);
    await mkCheck("five2", subject, L.five, 2);
    await mkCheck("draft1", subject, L.draft, 1);
    await mkCheck("hidden1", hiddenSubject, L.hidden, 1);

    me = await userDb(`lp-me-${tag}@test.local`);
    other = await userDb(`lp-other-${tag}@test.local`);
    boss = (await userDb(`lp-admin-${tag}@test.local`, undefined, { admin: true })).db;
    outsider = (await userDb(`lp-out-${tag}@test.local`)).db;
  });
  afterAll(async () => {
    for (const c of cleanups.reverse()) await c();
  });

  describe("읽기만 (확인 문항 없는 레슨)", () => {
    it("마지막 쪽이 아니면 수료하지 않고, 마지막 쪽에서 read 로 수료한다", async () => {
      const a = await page(me.db, L.read, 1, 3);
      expect(a.error).toBeNull();
      expect(a.data).toMatchObject({ last_page: 1, max_page: 1, page_count: 3, completed_at: null, completed_reason: null });
      const b = await page(me.db, L.read, 2, 3);
      expect(b.data).toMatchObject({ last_page: 2, max_page: 2, completed_at: null });
      const c = await page(me.db, L.read, 3, 3);
      expect(c.data).toMatchObject({ last_page: 3, max_page: 3, completed_reason: "read" });
      expect(c.data!.completed_at).not.toBeNull();
    });
    it("max_page 가 page_count 를 넘는 행은 만들 수 없다", async () => {
      const r = await lp(admin).from("lesson_progress").update({ max_page: 9, page_count: 3 }).eq("user_id", me.id).eq("lesson_id", L.read);
      expect(r.error?.message).toContain("lesson_progress_pages_check");
    });
    it("앞으로 돌아가도 수료·최대 쪽은 그대로다", async () => {
      const before = await row(me.id, L.read);
      const r = await page(me.db, L.read, 1, 3);
      expect(r.data).toMatchObject({ last_page: 1, max_page: 3, completed_reason: "read", completed_at: before!.completed_at });
    });
    it("한 쪽짜리 레슨은 첫 쪽에서 바로 수료", async () => {
      expect((await page(me.db, L.readOne, 1, 1)).data).toMatchObject({ completed_reason: "read" });
    });
    it("확인 문항이 있는 레슨은 마지막 쪽까지 읽어도 수료하지 않는다", async () => {
      expect((await page(me.db, L.all, 4, 4)).data).toMatchObject({ max_page: 4, completed_at: null, completed_reason: null });
    });
    it("본인 행만 읽힌다(RLS)", async () => {
      const mine = await lp(me.db).from("lesson_progress").select("lesson_id");
      expect(mine.data!.map((r) => r.lesson_id)).toContain(L.read);
      const theirs = await lp(other.db).from("lesson_progress").select("lesson_id").eq("lesson_id", L.read);
      expect(theirs.data).toEqual([]);
      const repo = lessonProgressRepo(me.db);
      expect((await repo.listBySubject(me.id, subject)).map((p) => p.lessonId)).toContain(L.read);
      expect(await repo.listBySubject(other.id, subject)).toEqual([]);
    });
  });

  describe("전부 정답 (all_correct)", () => {
    it("풀이가 없거나 일부만 풀었으면 바퀴도 수료도 없다", async () => {
      const a = await finish(me.db, L.all);
      expect(a.error).toBeNull();
      expect(a.data).toMatchObject({ check_rounds: 0, completed_at: null });
      await attempt(me.id, Q.all1, 1, true);
      expect((await finish(me.db, L.all)).data).toMatchObject({ check_rounds: 0, completed_at: null });
    });
    it("한 바퀴를 세고, 같은 풀이로 다시 알려도 두 번 세지 않는다", async () => {
      await attempt(me.id, Q.all2, 3, false);
      const a = await finish(me.db, L.all);
      expect(a.data).toMatchObject({ check_rounds: 1, completed_at: null });
      expect((await finish(me.db, L.all)).data).toMatchObject({ check_rounds: 1, completed_at: null });
    });
    it("틀린 것만 다시 풀어 맞히면(문항마다 가장 최근 답) 수료한다", async () => {
      await attempt(me.id, Q.all2, 1, true);
      const r = await finish(me.db, L.all);
      expect(r.data).toMatchObject({ check_rounds: 1, completed_reason: "all_correct" });
      expect(r.data!.completed_at).not.toBeNull();
    });
    it("수료 뒤에는 더 풀거나 틀려도 되돌리지 않고 더 세지도 않는다", async () => {
      const before = await row(me.id, L.all);
      await attempt(me.id, Q.all1, 2, false);
      const r = await finish(me.db, L.all);
      expect(r.data).toMatchObject({ check_rounds: 1, completed_reason: "all_correct", completed_at: before!.completed_at });
    });
    it("남의 풀이는 내 수료에 쓰이지 않는다", async () => {
      await attempt(other.id, Q.all1, 1, true);
      await attempt(other.id, Q.all2, 1, true);
      expect((await finish(other.db, L.all)).data).toMatchObject({ check_rounds: 1, completed_reason: "all_correct" });
      // 내 풀이 없이 남의 풀이로 수료한 사용자가 생기지 않는다
      const third = await userDb(`lp-third-${tag}@test.local`);
      expect((await finish(third.db, L.all)).data).toMatchObject({ check_rounds: 0, completed_at: null });
    });
    it("채점되지 않은 풀이(선택·정오 둘 다 null)는 풀이로 치지 않는다", async () => {
      const x = await userDb(`lp-ungraded-${tag}@test.local`);
      await attempt(x.id, Q.all1, null, null);
      await attempt(x.id, Q.all2, null, null);
      expect((await finish(x.db, L.all)).data).toMatchObject({ check_rounds: 0, completed_at: null });
    });
  });

  describe("5바퀴 (repeat5)", () => {
    it("다 못 맞혀도 인정된 바퀴가 5가 되면 수료한다. 4바퀴까지는 아니다", async () => {
      await attempt(me.id, Q.five1, 1, true);
      for (let round = 1; round <= 5; round++) {
        await attempt(me.id, Q.five1, 1, true); // 매 바퀴 모든 문항에 새 풀이가 있어야 센다
        await attempt(me.id, Q.five2, 2, false);
        const r = await finish(me.db, L.five);
        if (round < 5) expect(r.data).toMatchObject({ check_rounds: round, completed_at: null });
        else expect(r.data).toMatchObject({ check_rounds: 5, completed_reason: "repeat5" });
      }
    });
    it("문항 하나만 반복해서 풀면 바퀴가 늘지 않는다", async () => {
      const x = await userDb(`lp-one-${tag}@test.local`);
      await attempt(x.id, Q.five1, 1, true);
      await attempt(x.id, Q.five2, 2, false);
      expect((await finish(x.db, L.five)).data).toMatchObject({ check_rounds: 1 });
      for (let i = 0; i < 6; i++) {
        await attempt(x.id, Q.five2, 2, false);
        await finish(x.db, L.five);
      }
      expect((await finish(x.db, L.five)).data).toMatchObject({ check_rounds: 1, completed_at: null });
    });
    it("새 풀이 없이 finish 를 연타해도 바퀴가 늘지 않는다", async () => {
      const x = await userDb(`lp-spam-${tag}@test.local`);
      await attempt(x.id, Q.five1, 1, true);
      await attempt(x.id, Q.five2, 2, false);
      for (let i = 0; i < 8; i++) await finish(x.db, L.five);
      expect((await finish(x.db, L.five)).data).toMatchObject({ check_rounds: 1, completed_at: null });
    });
  });

  describe("조작 시도 거부", () => {
    it("진도 표에 직접 쓰기(삽입·수정·삭제)는 모두 거부된다", async () => {
      const ins = await lp(me.db).from("lesson_progress").insert({ user_id: me.id, lesson_id: L.none, subject_id: subject, completed_at: new Date().toISOString(), completed_reason: "read" });
      expect(ins.error).not.toBeNull();
      const upd = await lp(me.db).from("lesson_progress").update({ check_rounds: 99, completed_at: null, completed_reason: null }).eq("lesson_id", L.read);
      expect(upd.error).not.toBeNull();
      const del = await lp(me.db).from("lesson_progress").delete().eq("lesson_id", L.read);
      expect(del.error).not.toBeNull();
      expect(await row(me.id, L.none)).toBeNull();
      expect(await row(me.id, L.read)).toMatchObject({ completed_reason: "read" });
    });
    it("남의 이름으로는 함수를 불러도 내 행만 생긴다 (user_id 인자가 없다)", async () => {
      const before = await row(other.id, L.readOne);
      await page(me.db, L.readOne, 1, 1);
      expect(await row(other.id, L.readOne)).toEqual(before);
    });
    it("쪽 번호·쪽 수가 말이 안 되면 거부하고 기록을 바꾸지 않는다", async () => {
      const before = await row(me.id, L.read);
      for (const [p, n] of [[0, 3], [4, 3], [-1, 3], [1, 0], [1, 501], [2, 1]]) {
        const r = await page(me.db, L.read, p, n);
        expect(r.error?.message, `${p}/${n}`).toContain("invalid_page");
      }
      expect(await row(me.id, L.read)).toEqual(before);
    });
    it("확인 문항이 없는 레슨에서 바퀴를 알리면 거부한다", async () => {
      expect((await finish(me.db, L.read)).error?.message).toContain("no_check_questions");
    });
    it("없는 레슨·권한 없는 과목의 레슨은 같은 오류로 거부하고 진도를 만들지 않는다", async () => {
      const ghost = "00000000-0000-4000-8000-000000000000";
      for (const lesson of [ghost, L.hidden]) {
        expect((await page(outsider, lesson, 1, 1)).error?.message).toContain("lesson_not_found");
        expect((await finish(outsider, lesson)).error?.message).toContain("lesson_not_found");
      }
      const { data } = await lp(admin).from("lesson_progress").select("lesson_id").eq("lesson_id", L.hidden);
      expect(data).toEqual([]);
    });
    it("초안 레슨은 편집자(관리자)만 기록할 수 있다", async () => {
      expect((await page(me.db, L.draft, 1, 1)).error?.message).toContain("lesson_not_found");
      expect((await page(me.db, L.draftRead, 1, 1)).error?.message).toContain("lesson_not_found");
      expect((await finish(me.db, L.draft)).error?.message).toContain("lesson_not_found");
      expect((await page(boss, L.draftRead, 1, 1)).error).toBeNull();
    });
    it("anon 은 함수도 표도 못 쓴다", async () => {
      const a = anon();
      expect((await page(a, L.read, 1, 3)).error).not.toBeNull();
      expect((await finish(a, L.all)).error).not.toBeNull();
      expect((await lp(a).from("lesson_progress").select("*")).error).not.toBeNull();
    });
    it("내부 도우미 함수는 호출할 수 없다", async () => {
      expect((await lp(me.db).rpc("lesson_subject_for_caller", { p_lesson: L.read })).error).not.toBeNull();
    });
    it("과목을 읽을 수 없게 되면 기존 진도도 읽히지 않는다", async () => {
      const m = await userDb(`lp-member-${tag}@test.local`);
      await admin.schema("access").from("subject_members").insert({ subject_id: hiddenSubject, user_id: m.id });
      expect((await page(m.db, L.hidden, 1, 1)).error).toBeNull();
      expect((await lp(m.db).from("lesson_progress").select("lesson_id").eq("lesson_id", L.hidden)).data).toHaveLength(1);
      await admin.schema("access").from("subject_members").delete().eq("subject_id", hiddenSubject).eq("user_id", m.id);
      expect((await lp(m.db).from("lesson_progress").select("lesson_id").eq("lesson_id", L.hidden)).data).toEqual([]);
    });
    it("레슨이 지워지면 진도도 지워지고, 문항이 레슨에서 떨어져도 수료는 남는다", async () => {
      const x = await userDb(`lp-del-${tag}@test.local`);
      await page(x.db, L.readOne, 1, 1);
      expect(await row(x.id, L.readOne)).not.toBeNull();
      const tmp = await admin.schema("curriculum").from("lessons").insert({ subject_id: subject, unit_id: unit, title: `임시 ${tag}`, body_md: "x", status: "published" }).select("id").single();
      expect(tmp.error).toBeNull();
      await page(x.db, tmp.data!.id, 1, 1);
      await admin.schema("curriculum").from("lessons").delete().eq("id", tmp.data!.id);
      expect(await row(x.id, tmp.data!.id)).toBeNull();
      expect(await row(x.id, L.readOne)).toMatchObject({ completed_reason: "read" });
    });
  });
});
