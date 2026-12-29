import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { LESSON_META_COLUMNS } from "@/contexts/curriculum/server";
import { serviceDb, tempSubject, userDb } from "./helpers";

/**
 * 제한 과목 누출 검사 (PRD-learning-modes 3절).
 * 제한 과목 하나와 그 과목만 든 대분류를 만들고, ① 권한 없는 로그인 사용자 ② anon 키 ③ 게스트용 읽기 모델 함수로
 * 새 표·함수를 조회해 제한 과목 id·이름·대분류 id·이름이 한 번도 나오지 않는지 본다.
 * 표·함수·도구를 더하는 조각은 아래 probes 에 한 줄씩 더한다. 이름은 전부 지어낸 것이다.
 */
type Client = SupabaseClient<Database>;
/** hiddenSubjectId: 제한 과목 id (과목을 인자로 받는 함수용) */
type Probe = { name: string; run: (db: Client, hiddenSubjectId: string) => PromiseLike<{ data: unknown; error: unknown }> };

/** 제한 과목의 문항 id (beforeAll 에서 채운다). 풀이 기록 함수 검사용 */
let hiddenQuestion = "";
/** 제한 과목·대분류·단원·레슨의 옛 키워드와 그 범위 (beforeAll 에서 채운다). 옛 키워드 찾기 함수 검사용 */
let hiddenSlugs = { subject: "", category: "", unit: "", unitScope: "", lesson: "", lessonUnit: "" };

const probes: Probe[] = [
  { name: "catalog.categories 표", run: (db) => db.schema("catalog").from("categories").select("*") },
  { name: "catalog.subjects 표 (category_id·short_name 포함)", run: (db) => db.schema("catalog").from("subjects").select("*") },
  { name: "catalog.units 표 (slug 포함)", run: (db) => db.schema("catalog").from("units").select("*") },
  { name: "catalog.slug_history 표 (옛 주소 키워드)", run: (db) => db.schema("catalog").from("slug_history").select("*") },
  { name: "curriculum.slug_history 표 (레슨 옛 주소 키워드)", run: (db) => db.schema("curriculum").from("slug_history").select("*") },
  { name: "catalog.resolve_old_slug(제한 과목 옛 키워드)", run: (db) => db.schema("catalog").rpc("resolve_old_slug", { p_kind: "subject", p_slug: hiddenSlugs.subject }) },
  { name: "catalog.resolve_old_slug(제한 대분류 옛 키워드)", run: (db) => db.schema("catalog").rpc("resolve_old_slug", { p_kind: "category", p_slug: hiddenSlugs.category }) },
  { name: "catalog.resolve_old_slug(제한 과목 단원 옛 키워드)", run: (db) => db.schema("catalog").rpc("resolve_old_slug", { p_kind: "unit", p_scope: hiddenSlugs.unitScope, p_slug: hiddenSlugs.unit }) },
  { name: "curriculum.resolve_old_lesson_slug(제한 과목 레슨 옛 키워드)", run: (db) => db.schema("curriculum").rpc("resolve_old_lesson_slug", { p_unit: hiddenSlugs.lessonUnit, p_slug: hiddenSlugs.lesson }) },
  { name: "catalog.mode_overview()", run: (db) => db.schema("catalog").rpc("mode_overview") },
  { name: "catalog.guest_mode_overview()", run: (db) => db.schema("catalog").rpc("guest_mode_overview") },
  { name: "curriculum.tracks 표", run: (db) => db.schema("curriculum").from("tracks").select("*") },
  { name: "curriculum.lessons 표", run: (db) => db.schema("curriculum").from("lessons").select("*") },
  { name: "curriculum.lessons 메타 조회", run: (db) => db.schema("curriculum").from("lessons").select(LESSON_META_COLUMNS) },
  { name: "curriculum.summaries 표", run: (db) => db.schema("curriculum").from("summaries").select("*") },
  { name: "curriculum.editable_subject_ids()", run: (db) => db.schema("curriculum").rpc("editable_subject_ids") },
  { name: "catalog.questions 표 (kind·lesson_id 포함)", run: (db) => db.schema("catalog").from("questions").select("*") },
  { name: "catalog.questions 개념 확인 문항만", run: (db) => db.schema("catalog").from("questions").select("*, choices(*)").eq("kind", "check") },
  { name: "catalog.question_counts_by_unit(제한 과목)", run: (db, s) => db.schema("catalog").rpc("question_counts_by_unit", { p_subject: s }) },
  { name: "catalog.question_counts_by_subject()", run: (db) => db.schema("catalog").rpc("question_counts_by_subject") },
  { name: "learning.question_stats(제한 과목)", run: (db, s) => db.schema("learning").rpc("question_stats", { p_subject: s }) },
  { name: "learning.unsolved_questions(제한 과목)", run: (db, s) => db.schema("learning").rpc("unsolved_questions", { p_subject: s }) },
  { name: "learning.unit_round_scores(제한 과목)", run: (db, s) => db.schema("learning").rpc("unit_round_scores", { p_subject: s }) },
  { name: "learning.unit_attempt_counts(제한 과목)", run: (db, s) => db.schema("learning").rpc("unit_attempt_counts", { p_subject: s }) },
  { name: "learning.unit_progress(제한 과목)", run: (db, s) => db.schema("learning").rpc("unit_progress", { p_subject: s }) },
  { name: "curriculum.guest_summaries(제한 과목)", run: (db, s) => db.schema("curriculum").rpc("guest_summaries", { p_subject: s }) },
  { name: "curriculum.lesson_checks(제한 과목)", run: (db, s) => db.schema("curriculum").rpc("lesson_checks", { p_subject: s }) },
  { name: "learning.lesson_progress 표", run: (db) => db.schema("learning").from("lesson_progress").select("*") },
  { name: "learning.subject_activity()", run: (db) => db.schema("learning").rpc("subject_activity") },
  // 고른 선지 표: 제한 과목 멤버의 풀이·응시 id 가 비밀 목록에 있다 (beforeAll 끝)
  { name: "learning.attempt_choices 표", run: (db) => db.schema("learning").from("attempt_choices").select("*") },
  { name: "learning.exam_answer_choices 표", run: (db) => db.schema("learning").from("exam_answer_choices").select("*") },
  // 풀이 기록 함수: 거부가 정상이다(오류 글자는 data 로 옮겨 비밀 검사, 기록되면 error 로 실패). 오류 글자에 제한 과목 정보가 없어야 한다
  { name: "learning.record_attempt(숨은 문항)", run: async (db) => { const r = await db.schema("learning").rpc("record_attempt", { p_question: hiddenQuestion, p_ords: [1] }); return { data: r.error?.message ?? r.data, error: r.error ? null : "권한 없는 사용자가 기록함" }; } },
  // storage: 레슨 그림 버킷. 제한 과목 폴더와 버킷 맨 위 목록에 제한 과목 그림이 보이면 안 된다 (조각 11)
  { name: "storage lesson-images 제한 과목 폴더 목록", run: (db, s) => db.storage.from("lesson-images").list(s) },
  { name: "storage lesson-images 맨 위 목록", run: (db) => db.storage.from("lesson-images").list("") },
];

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

describe("제한 과목 누출 검사", () => {
  const admin = serviceDb();
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let secrets: string[] = [];
  let hidden: { subjectId: string; categoryId: string; draftLessonId: string; draftSecret: string; draftCheckId: string; publishedCheckId: string };
  let open: { subjectId: string; subjectName: string; categoryId: string; categoryName: string };
  let openDraftCheck: { id: string; secret: string; publishedId: string };
  let outsider: Client;
  let member: Client;
  let hiddenImage: { path: string; file: string };
  let orphans: { hiddenId: string; hiddenSecret: string; openId: string; openSecret: string };

  const category = async (name: string) => {
    const { data, error } = await admin.schema("catalog").from("categories").insert({ name, sort: 1 }).select("id").single();
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("categories").delete().eq("id", data.id)));
    return data.id;
  };
  /** 트랙 하나, 게시 레슨 하나, 초안 레슨 하나, 게시 요약 하나. 초안 문장은 따로 돌려준다 */
  const lessons = async (subjectId: string, label: string) => {
    const c = admin.schema("curriculum");
    const { data: unit, error: uErr } = await admin.schema("catalog").from("units").insert([{ subject_id: subjectId, title: `${label} 단원 ${tag}` }, { subject_id: subjectId, title: `${label} 둘째 단원 ${tag}` }]).select("id");
    if (uErr) throw uErr;
    const { data: track, error: tErr } = await c.from("tracks").insert({ subject_id: subjectId, name: `${label} 트랙 ${tag}` }).select("id").single();
    if (tErr) throw tErr;
    const draftSecret = `${label} 초안 본문 ${tag}`;
    const { data: rows, error } = await c.from("lessons").insert([
      { subject_id: subjectId, unit_id: unit[0].id, track_id: track.id, title: `${label} 레슨 ${tag}`, body_md: `${label} 레슨 본문 ${tag}`, status: "published" },
      { subject_id: subjectId, unit_id: unit[1].id, title: `${label} 초안 ${tag}`, body_md: draftSecret, status: "draft" },
    ]).select("id, status");
    if (error) throw error;
    const { error: sErr } = await c.from("summaries").insert({ subject_id: subjectId, body: { conclusion: `${label} 요약 결론 ${tag}` }, status: "published" });
    if (sErr) throw sErr;
    // 개념 확인 문항: 게시 레슨에 하나, 초안 레슨에 하나 (세트 없음)
    const draftLessonId = rows.find((r) => r.status === "draft")!.id;
    const draftCheckSecret = `${label} 초안 확인 문항 ${tag}`;
    const { data: checks, error: cErr } = await admin.schema("catalog").from("questions").insert([
      { subject_id: subjectId, kind: "check", lesson_id: rows.find((r) => r.status === "published")!.id, unit_id: unit[0].id, ord: 1, prompt: `${label} 확인 문항 ${tag}`, correct_choice: 1 },
      { subject_id: subjectId, kind: "check", lesson_id: draftLessonId, unit_id: unit[1].id, ord: 1, prompt: draftCheckSecret, correct_choice: 1 },
    ]).select("id, lesson_id");
    if (cErr) throw cErr;
    const draftCheckId = checks.find((c) => c.lesson_id === draftLessonId)!.id;
    const publishedCheckId = checks.find((c) => c.lesson_id !== draftLessonId)!.id;
    return { trackName: `${label} 트랙 ${tag}`, draftLessonId, draftSecret, draftCheckSecret, draftCheckId, publishedCheckId, texts: [`${label} 레슨 ${tag}`, `${label} 레슨 본문 ${tag}`, `${label} 요약 결론 ${tag}`, `${label} 확인 문항 ${tag}`, draftCheckId, publishedCheckId] };
  };
  const fill = async (subjectId: string, categoryId: string, shortName: string) => {
    const { error } = await admin.schema("catalog").from("subjects").update({ category_id: categoryId, short_name: shortName }).eq("id", subjectId);
    if (error) throw error;
    const { data: set } = await admin.schema("catalog").from("question_sets").insert({ subject_id: subjectId, title: `세트 ${tag}` }).select("id").single();
    const { data: q, error: qErr } = await admin.schema("catalog").from("questions").insert({ subject_id: subjectId, set_id: set!.id, ord: 1, prompt: `지어낸 질문 ${tag}`, choice_count: 4, correct_choice: 1 }).select("id").single();
    if (qErr) throw qErr;
    const { error: chErr } = await admin.schema("catalog").from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.id, ord, text: `선지 ${ord}` })));
    if (chErr) throw chErr;
    return q.id;
  };

  beforeAll(async () => {
    const res = await tempSubject("restricted"); cleanups.push(res.cleanup);
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const hiddenCategoryName = `숨은 갈래 ${tag}`;
    const hiddenShortName = `숨은 짧은 이름 ${tag}`;
    const openCategoryName = `열린 갈래 ${tag}`;
    const hiddenLessons = await lessons(res.id, "숨은");
    const openLessons = await lessons(pub.id, "열린");
    openDraftCheck = { id: openLessons.draftCheckId, secret: openLessons.draftCheckSecret, publishedId: openLessons.publishedCheckId };
    hidden = { subjectId: res.id, categoryId: await category(hiddenCategoryName), draftLessonId: hiddenLessons.draftLessonId, draftSecret: hiddenLessons.draftSecret, draftCheckId: hiddenLessons.draftCheckId, publishedCheckId: hiddenLessons.publishedCheckId };
    open = { subjectId: pub.id, subjectName: pub.name, categoryId: await category(openCategoryName), categoryName: openCategoryName };
    const hiddenQuestionId = await fill(res.id, hidden.categoryId, hiddenShortName);
    hiddenQuestion = hiddenQuestionId;
    await fill(pub.id, open.categoryId, `열린 짧은 이름 ${tag}`);
    secrets = [res.id, res.name, hidden.categoryId, hiddenCategoryName, hiddenShortName, hiddenLessons.trackName, hidden.draftSecret, hiddenLessons.draftCheckSecret, ...hiddenLessons.texts];

    // 주소 키워드: 제한 과목·그 대분류·단원·레슨의 키워드를 두 번 바꿔 옛 키워드 기록을 만든다. 옛 값·지금 값 모두 비밀이다
    // (자동 키워드는 공개 쪽 것과 겹칠 수 있어 비밀 검사가 헛짚으므로, 겹치지 않는 값으로 바꾼다)
    const k = `leak-${tag.replace(/_/g, "-").toLowerCase()}`;
    const { data: hu } = await admin.schema("catalog").from("units").select("id, parent_id").eq("subject_id", res.id).order("created_at").limit(1).single();
    const { data: hl } = await admin.schema("curriculum").from("lessons").select("id, unit_id").eq("subject_id", res.id).eq("status", "published").single();
    const renames: [() => PromiseLike<{ error: unknown }>, string][] = [];
    for (const n of ["old", "now"]) {
      renames.push(
        [() => admin.schema("catalog").from("subjects").update({ slug: `${k}-subject-${n}` }).eq("id", res.id), `${k}-subject-${n}`],
        [() => admin.schema("catalog").from("categories").update({ slug: `${k}-category-${n}` }).eq("id", hidden.categoryId), `${k}-category-${n}`],
        [() => admin.schema("catalog").from("units").update({ slug: `${k}-unit-${n}` }).eq("id", hu!.id), `${k}-unit-${n}`],
        [() => admin.schema("curriculum").from("lessons").update({ slug: `${k}-lesson-${n}` }).eq("id", hl!.id), `${k}-lesson-${n}`],
      );
    }
    for (const [run, slug] of renames) {
      const { error: sErr } = await run();
      if (sErr) throw sErr;
      secrets.push(slug);
    }
    hiddenSlugs = { subject: `${k}-subject-old`, category: `${k}-category-old`, unit: `${k}-unit-old`, unitScope: hu!.parent_id ?? res.id, lesson: `${k}-lesson-old`, lessonUnit: hl!.unit_id };

    // 제한 과목의 그림 하나: 게시 레슨이 참조한다 (멤버는 읽고, 비멤버·게스트는 못 읽어야 한다)
    const file = `${crypto.randomUUID()}.png`;
    hiddenImage = { path: `${res.id}/${file}`, file };
    const up = await admin.storage.from("lesson-images").upload(hiddenImage.path, new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
    if (up.error) throw up.error;
    cleanups.push(async () => void (await admin.storage.from("lesson-images").remove([hiddenImage.path])));
    const { error: imgErr } = await admin.schema("curriculum").from("lessons").update({ body_md: `숨은 레슨 본문 ${tag}\n![](mcq-image:${hiddenImage.path})` }).eq("subject_id", res.id).eq("status", "published");
    if (imgErr) throw imgErr;
    secrets.push(file);

    // 레슨에서 떨어진 개념 확인 문항(lesson_id null): 편집자만 읽는다 (공개 과목이어도, 멤버여도)
    const orphan = async (subjectId: string, label: string) => {
      const secret = `${label} 떨어진 확인 문항 ${tag}`;
      const { data, error: oErr } = await admin.schema("catalog").from("questions").insert({ subject_id: subjectId, kind: "check", lesson_id: null, set_id: null, ord: 1, prompt: secret, correct_choice: 1 }).select("id").single();
      if (oErr) throw oErr;
      return { id: data.id, secret };
    };
    const oh = await orphan(res.id, "숨은");
    const oo = await orphan(pub.id, "열린");
    orphans = { hiddenId: oh.id, hiddenSecret: oh.secret, openId: oo.id, openSecret: oo.secret };
    secrets.push(oh.secret, oh.id);

    outsider = (await userDb(`leak-outsider-${tag}@example.com`)).db;
    const m = await userDb(`leak-member-${tag}@example.com`);
    member = m.db;
    const { error } = await admin.schema("access").from("subject_members").insert({ subject_id: res.id, user_id: m.id });
    if (error) throw error;

    // 멤버가 제한 과목 문항을 풀고 모의고사 답을 남긴다 → 고른 선지 표에 행이 생긴다. 그 풀이·응시 id 는 비밀이다
    // 풀이는 기록 함수로 (제한 과목 멤버는 통과해야 한다)
    const rec = await member.schema("learning").rpc("record_attempt", { p_question: hiddenQuestionId, p_ords: [2] });
    if (rec.error) throw rec.error;
    const att = { data: { id: rec.data } };
    const sit = await member.schema("learning").rpc("exam_start", { p_subject: res.id, p_title: `숨은 모의 ${tag}`, p_paper_kind: "fixed", p_paper_ref: { tag }, p_question_ids: [hiddenQuestionId], p_duration_sec: 300 });
    if (sit.error) throw sit.error;
    const ans = await member.schema("learning").rpc("exam_answer", { p_sitting: sit.data, p_question: hiddenQuestionId, p_ord: 3 });
    if (ans.error) throw ans.error;
    // 검사 자체 확인: 행이 실제로 있다
    expect((await admin.schema("learning").from("attempt_choices").select("ord").eq("attempt_id", att.data.id)).data).toEqual([{ ord: 2 }]);
    expect((await admin.schema("learning").from("exam_answer_choices").select("ord").eq("sitting_id", sit.data)).data).toEqual([{ ord: 3 }]);
    secrets.push(att.data.id, sit.data);
  });
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const expectNoLeak = async (db: Client, opts: { mayFail: boolean }) => {
    for (const p of probes) {
      const { data, error } = await p.run(db, hidden.subjectId);
      if (!opts.mayFail) expect(error, p.name).toBeNull();
      const text = JSON.stringify({ data, error });
      for (const s of secrets) expect(text.includes(s), `${p.name} 에 제한 과목 정보(${s})가 보임`).toBe(false);
    }
  };

  it("① 권한 없는 로그인 사용자에게 제한 과목과 그 대분류가 보이지 않는다", async () => {
    await expectNoLeak(outsider, { mayFail: false });
    // 검사가 헛돌지 않는지: 공개 과목과 그 대분류는 보인다
    const { data: cats } = await outsider.schema("catalog").from("categories").select("id").in("id", [hidden.categoryId, open.categoryId]);
    expect(cats?.map((c) => c.id)).toEqual([open.categoryId]);
    const { data: rows } = await outsider.schema("catalog").rpc("mode_overview");
    const mine = rows!.filter((r) => r.subject_id === open.subjectId);
    expect(mine.map((r) => r.mode).sort()).toEqual(["practice", "roadmap", "summary"]);
    expect(mine[0]).toMatchObject({ category_id: open.categoryId, category_name: open.categoryName, content_count: 1 });
    // 공개 과목의 게시 레슨·요약은 보이고 초안은 안 보인다
    const { data: ls } = await outsider.schema("curriculum").from("lessons").select("status").eq("subject_id", open.subjectId);
    expect(ls).toEqual([{ status: "published" }]);
  });

  it("② anon 키로는 대분류 표·로그인용 읽기 모델을 못 읽고, 어디에도 제한 과목이 없다", async () => {
    const a = anon();
    await expectNoLeak(a, { mayFail: true });
    const cats = await a.schema("catalog").from("categories").select("id");
    expect(cats.data ?? []).toEqual([]);
    expect(cats.error).not.toBeNull();
    expect((await a.schema("catalog").rpc("mode_overview")).error).not.toBeNull();
    const { error } = await a.schema("catalog").from("categories").insert({ name: `몰래 ${tag}` });
    expect(error).not.toBeNull();
    for (const table of ["tracks", "lessons", "summaries"] as const) {
      const r = await a.schema("curriculum").from(table).select("id");
      expect(r.error, `anon 이 curriculum.${table} 를 읽음`).not.toBeNull();
    }
    expect((await a.schema("curriculum").from("tracks").insert({ subject_id: open.subjectId, name: `몰래 ${tag}` })).error).not.toBeNull();
  });

  it("③ 게스트용 읽기 모델은 누가 불러도 공개 과목만 돌려준다 (anon·로그인·service role)", async () => {
    for (const db of [anon(), outsider, member, admin]) {
      const { data, error } = await db.schema("catalog").rpc("guest_mode_overview");
      expect(error).toBeNull();
      expect(data!.every((r) => r.visibility === "public")).toBe(true);
      const text = JSON.stringify(data);
      for (const s of secrets) expect(text.includes(s)).toBe(false);
      expect(data!.some((r) => r.subject_id === open.subjectId && r.category_name === open.categoryName)).toBe(true);
    }
  });

  it("옛 주소 키워드: 외부인·anon 은 찾지 못하고(anon 은 실행 권한 없음), 멤버는 찾는다", async () => {
    const find = (db: Client) => Promise.all([
      db.schema("catalog").rpc("resolve_old_slug", { p_kind: "subject", p_slug: hiddenSlugs.subject }),
      db.schema("catalog").rpc("resolve_old_slug", { p_kind: "category", p_slug: hiddenSlugs.category }),
      db.schema("catalog").rpc("resolve_old_slug", { p_kind: "unit", p_scope: hiddenSlugs.unitScope, p_slug: hiddenSlugs.unit }),
      db.schema("curriculum").rpc("resolve_old_lesson_slug", { p_unit: hiddenSlugs.lessonUnit, p_slug: hiddenSlugs.lesson }),
    ]);
    for (const r of await find(outsider)) {
      expect(r.error).toBeNull();
      expect(r.data).toBeNull();
    }
    for (const r of await find(anon())) expect(r.error).not.toBeNull();
    const seen = await find(member);
    expect(seen.map((r) => r.data === null)).toEqual([false, false, false, false]);
    expect(seen[0].data).toBe(hidden.subjectId);
  });

  it("검사 자체 확인: 멤버에게는 제한 과목과 그 대분류가 보인다", async () => {
    const { data: cats } = await member.schema("catalog").from("categories").select("id").in("id", [hidden.categoryId, open.categoryId]);
    expect(cats?.map((c) => c.id).sort()).toEqual([hidden.categoryId, open.categoryId].sort());
    const { data: rows } = await member.schema("catalog").rpc("mode_overview");
    expect(rows!.some((r) => r.subject_id === hidden.subjectId && r.category_id === hidden.categoryId)).toBe(true);
    expect(rows!.find((r) => r.subject_id === hidden.subjectId && r.mode === "roadmap")?.content_count).toBe(1);
  });

  it("초안 레슨은 제한 과목 멤버에게도 보이지 않는다", async () => {
    const { data, error } = await member.schema("curriculum").from("lessons").select("*").eq("subject_id", hidden.subjectId);
    expect(error).toBeNull();
    expect(data!.map((r) => r.status)).toEqual(["published"]);
    expect(JSON.stringify(data).includes(hidden.draftSecret)).toBe(false);
    expect((await member.schema("curriculum").from("lessons").select("id").eq("id", hidden.draftLessonId)).data).toEqual([]);
  });

  it("초안 레슨의 개념 확인 문항은 멤버에게도 보이지 않고, 게시 레슨의 것은 보인다", async () => {
    const { data, error } = await member.schema("catalog").from("questions").select("id").in("id", [hidden.draftCheckId, hidden.publishedCheckId]);
    expect(error).toBeNull();
    expect(data).toEqual([{ id: hidden.publishedCheckId }]);
    // 공개 과목: 로그인 사용자는 게시 레슨의 확인 문항만, anon 은 확인 문항을 하나도 못 본다
    const seen = await outsider.schema("catalog").from("questions").select("id").in("id", [openDraftCheck.id, openDraftCheck.publishedId]);
    expect(seen.data).toEqual([{ id: openDraftCheck.publishedId }]);
    const guest = await anon().schema("catalog").from("questions").select("id, prompt, kind").eq("subject_id", open.subjectId);
    expect(guest.error).toBeNull();
    expect(guest.data!.map((q) => q.kind)).toEqual(["normal"]);
    expect(guest.data!.some((q) => q.id === openDraftCheck.id || q.id === openDraftCheck.publishedId)).toBe(false);
    expect(JSON.stringify(guest.data).includes(openDraftCheck.secret)).toBe(false);
  });

  it("레슨에서 떨어진 개념 확인 문항은 멤버·외부인·anon 에게 보이지 않고 편집자(관리자)에게는 보인다", async () => {
    const ids = [orphans.hiddenId, orphans.openId];
    for (const db of [member, outsider, anon()]) {
      const r = await db.schema("catalog").from("questions").select("id, prompt").in("id", ids);
      expect(r.data ?? [], "떨어진 확인 문항이 보임").toEqual([]);
      expect(JSON.stringify(r).includes(orphans.openSecret)).toBe(false);
    }
    const boss = (await userDb(`leak-boss-${tag}@example.com`, undefined, { admin: true })).db;
    const seen = await boss.schema("catalog").from("questions").select("id").in("id", ids);
    expect(seen.data?.map((r) => r.id).sort()).toEqual(ids.sort());
  });

  it("제한 과목 그림은 비멤버·게스트가 목록·서명·내려받기로 못 열고, 멤버는 연다", async () => {
    const bucket = (db: Client) => db.storage.from("lesson-images");
    for (const db of [outsider, anon()]) {
      expect((await bucket(db).list(hidden.subjectId)).data ?? []).toEqual([]);
      expect((await bucket(db).createSignedUrl(hiddenImage.path, 60)).data).toBeNull();
      expect((await bucket(db).download(hiddenImage.path)).data).toBeNull();
      expect((await bucket(db).createSignedUrls([hiddenImage.path], 60)).data?.every((r) => !r.signedUrl) ?? true).toBe(true);
    }
    // 비공개 버킷이라 공개 주소로도 열리지 않는다
    expect((await fetch(bucket(anon()).getPublicUrl(hiddenImage.path).data.publicUrl)).status).not.toBe(200);
    // 검사 자체 확인: 게시 레슨이 참조하는 그림은 멤버에게 보인다
    expect((await bucket(member).createSignedUrl(hiddenImage.path, 60)).data?.signedUrl).toBeTruthy();
    expect((await bucket(member).list(hidden.subjectId)).data?.map((o) => o.name)).toEqual([hiddenImage.file]);
  });

  it("멤버에서 빠지면 그 대분류도 바로 사라진다", async () => {
    const m = await userDb(`leak-leaver-${tag}@example.com`);
    await admin.schema("access").from("subject_members").insert({ subject_id: hidden.subjectId, user_id: m.id });
    expect((await m.db.schema("catalog").from("categories").select("id").eq("id", hidden.categoryId)).data).toHaveLength(1);
    await admin.schema("access").from("subject_members").delete().eq("subject_id", hidden.subjectId).eq("user_id", m.id);
    await expectNoLeak(m.db, { mayFail: false });
  });
});
