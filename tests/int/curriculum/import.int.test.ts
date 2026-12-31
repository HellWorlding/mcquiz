import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 레슨 반입 함수 curriculum.import_lesson 과 후속 규칙 (학습 모드 10/19). 이름·문장은 전부 지어낸 것이다.
 * 권한(관리자·개인 과목 주인만), 재반입(version·확인 문항·진도 자르기), version 직접 쓰기 거부, 떨어진 확인 문항 읽기, 게스트 요약.
 */
type Client = SupabaseClient<Database>;
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const q = (prompt: string, correct = 1, extra: Record<string, unknown> = {}) => ({
  prompt,
  choices: [1, 2, 3, 4].map((o) => ({ ord: o, text: `${prompt} 선지 ${o}`, explanation: null })),
  correct_choice: correct,
  explanation: null, hint: null, topic: null, difficulty: null, tags: [], format: "markdown",
  ...extra,
});

describe("레슨 반입 (curriculum.import_lesson)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let restricted: string;
  let unit: string;
  let boss: { db: Client; id: string };
  let member: { db: Client; id: string };
  let outsider: { db: Client; id: string };
  let owner: { db: Client; id: string };
  let personal: string;
  let personalUnit: string;
  let pubId: string;

  const mkUnit = async (subjectId: string, title: string) => {
    const r = await admin.schema("catalog").from("units").insert({ subject_id: subjectId, title }).select("id").single();
    if (r.error) throw r.error;
    return r.data.id;
  };
  const imp = (c: Client, o: { subject?: string; unit?: string; track?: string | null; title?: string; body?: string; status?: string; pages?: number; questions?: unknown[]; dry?: boolean }) =>
    c.schema("curriculum").rpc("import_lesson", {
      p_subject: o.subject ?? restricted, p_unit: o.unit ?? unit, p_track: (o.track ?? null) as string, p_title: o.title ?? `지어낸 레슨 ${tag}`,
      p_body_md: o.body ?? "## 가\n지어낸 본문", p_status: o.status ?? "published", p_page_count: o.pages ?? 1,
      p_questions: (o.questions ?? []) as never, p_dry_run: o.dry ?? false,
    });
  const checksOf = async (lessonId: string) => (await admin.schema("catalog").from("questions").select("id, prompt, ord, lesson_id, kind, set_id, unit_id").eq("lesson_id", lessonId).order("ord")).data!;

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    restricted = s.id;
    unit = await mkUnit(restricted, `반입 단원 ${tag}`);
    boss = await userDb(`imp-admin-${tag}@example.com`, undefined, { admin: true });
    member = await userDb(`imp-member-${tag}@example.com`);
    outsider = await userDb(`imp-outsider-${tag}@example.com`);
    owner = await userDb(`imp-owner-${tag}@example.com`);
    await admin.schema("access").from("subject_members").insert({ subject_id: restricted, user_id: member.id });
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    pubId = pub.id;
    const { data, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (error) throw error;
    personal = data;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", personal)));
    personalUnit = await mkUnit(personal, `내 단원 ${tag}`);
  });

  it("권한 없는 반입은 거부된다: 멤버·외부인·anon·남의 개인 과목의 관리자", async () => {
    for (const who of [member, outsider]) {
      const r = await imp(who.db, {});
      expect(r.error?.code).toBe("42501");
      const dry = await imp(who.db, { dry: true });
      expect(dry.error?.code).toBe("42501");
    }
    expect((await imp(anon(), {})).error).not.toBeNull();
    // 관리자도 남의 개인 과목에는 못 넣는다, 개인 과목 주인도 남의 과목(공개)에는 못 넣는다
    expect((await imp(boss.db, { subject: personal, unit: personalUnit })).error?.code).toBe("42501");
    const pubUnit = await mkUnit(pubId, `공개 단원 ${tag}`);
    expect((await imp(owner.db, { subject: pubId, unit: pubUnit })).error?.code).toBe("42501");
    // 없는 과목은 권한 없음과 같은 오류
    expect((await imp(boss.db, { subject: "00000000-0000-4000-8000-000000000000" })).error?.code).toBe("42501");
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", restricted)).data).toEqual([]);
  });

  it("다른 과목의 단원·트랙은 거부된다", async () => {
    const other = await mkUnit(personal, `다른 단원 ${tag}`);
    expect((await imp(boss.db, { unit: other })).error?.code).toBe("22023");
    const track = await admin.schema("curriculum").from("tracks").insert({ subject_id: personal, name: `남의 트랙 ${tag}` }).select("id").single();
    expect((await imp(boss.db, { track: track.data!.id })).error?.code).toBe("22023");
  });

  it("관리자 반입: 새 레슨은 version 1, 확인 문항은 세트 없이 check 로 레슨 단원에 붙는다. check 모드는 아무것도 쓰지 않는다", async () => {
    const dry = await imp(boss.db, { questions: [q("확인 하나"), q("확인 둘", 2)], dry: true });
    expect(dry.data).toMatchObject({ action: "create", version: 1, dry_run: true, checks: { add: 2, keep: 0, detach: 0, delete: 0 } });
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("subject_id", restricted)).data).toEqual([]);
    const r = await imp(boss.db, { questions: [q("확인 하나"), q("확인 둘", 2)] });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ action: "create", version: 1, checks: { add: 2 } });
    const id = (r.data as { lesson_id: string }).lesson_id;
    const rows = await checksOf(id);
    expect(rows.map((x) => [x.prompt, x.ord, x.kind, x.set_id, x.unit_id])).toEqual([["확인 하나", 1, "check", null, unit], ["확인 둘", 2, "check", null, unit]]);
    const { data: lesson } = await admin.schema("curriculum").from("lessons").select("version, status, created_by").eq("id", id).single();
    expect(lesson).toMatchObject({ version: 1, status: "published", created_by: boss.id });
  });

  it("재반입: version+1, 같은 문항은 유지, 기록 있는 옛 문항은 떼고 기록 없는 것은 지운다, 진도는 새 쪽 수로 잘린다", async () => {
    const u2 = await mkUnit(restricted, `재반입 단원 ${tag}`);
    const first = await imp(boss.db, { unit: u2, body: "## 가\n하나\n## 나\n둘\n## 다\n셋", pages: 3, questions: [q("남길 문항"), q("바뀔 문항"), q("지워질 문항")] });
    const id = (first.data as { lesson_id: string }).lesson_id;
    const [keep, changed, gone] = await checksOf(id);
    // 풀이 기록: 남길·바뀔 문항에만 있다
    await admin.schema("learning").from("attempts").insert([{ user_id: member.id, question_id: keep.id, selected_ord: 1, is_correct: true }, { user_id: member.id, question_id: changed.id, selected_ord: 2, is_correct: false }]);
    // 진도: 마지막 쪽까지 읽은 사람, 수료한 사람
    await admin.schema("learning").from("lesson_progress").insert([
      { user_id: member.id, lesson_id: id, subject_id: restricted, last_page: 3, max_page: 3, page_count: 3 },
      { user_id: outsider.id, lesson_id: id, subject_id: restricted, last_page: 2, max_page: 3, page_count: 3, completed_at: new Date().toISOString(), completed_reason: "repeat5" },
    ]);
    const plan = await imp(boss.db, { unit: u2, title: "새 제목", body: "## 가\n하나만", pages: 1, dry: true, questions: [q("남길 문항", 1, { explanation: "새 해설" }), q("바뀐 문항 문장", 2), q("새로 추가")] });
    expect(plan.data).toMatchObject({ action: "update", version: 2, checks: { add: 2, keep: 1, detach: 1, delete: 1 }, progress_trimmed: 2 });
    expect((await checksOf(id)).map((x) => x.prompt)).toEqual(["남길 문항", "바뀔 문항", "지워질 문항"]); // check 모드는 쓰지 않았다

    const r = await imp(boss.db, { unit: u2, title: "새 제목", body: "## 가\n하나만", pages: 1, questions: [q("남길 문항", 1, { explanation: "새 해설" }), q("바뀐 문항 문장", 2), q("새로 추가")] });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ lesson_id: id, action: "update", version: 2, checks: { add: 2, keep: 1, detach: 1, delete: 1 } });
    const lesson = (await admin.schema("curriculum").from("lessons").select("title, body_md, version").eq("id", id).single()).data;
    expect(lesson).toEqual({ title: "새 제목", body_md: "## 가\n하나만", version: 2 });
    const now = await checksOf(id);
    expect(now.map((x) => [x.prompt, x.ord])).toEqual([["남길 문항", 1], ["바뀐 문항 문장", 2], ["새로 추가", 3]]);
    expect(now.find((x) => x.prompt === "남길 문항")!.id).toBe(keep.id); // 같은 행이 유지됐다
    expect((await admin.schema("catalog").from("questions").select("explanation").eq("id", keep.id).single()).data?.explanation).toBe("새 해설");
    // 기록 있던 바뀐 문항은 남아 있고 레슨에서만 떨어졌다, 기록 없던 문항은 지워졌다
    expect((await admin.schema("catalog").from("questions").select("lesson_id, kind").eq("id", changed.id).single()).data).toEqual({ lesson_id: null, kind: "check" });
    expect((await admin.schema("catalog").from("questions").select("id").eq("id", gone.id)).data).toEqual([]);
    expect((await admin.schema("learning").from("attempts").select("id").eq("question_id", changed.id)).data).toHaveLength(1);
    // 진도: 새 쪽 수로 잘리고 수료는 유지
    const prog = (await admin.schema("learning").from("lesson_progress").select("user_id, last_page, max_page, page_count, completed_reason").eq("lesson_id", id)).data!;
    expect(prog.find((p) => p.user_id === member.id)).toMatchObject({ last_page: 1, max_page: 1, page_count: 1, completed_reason: null });
    expect(prog.find((p) => p.user_id === outsider.id)).toMatchObject({ last_page: 1, max_page: 1, page_count: 1, completed_reason: "repeat5" });

    // 떨어진 확인 문항은 멤버·외부인에게 안 보이고, 편집자(관리자)에게는 보인다
    for (const who of [member, outsider]) {
      expect((await who.db.schema("catalog").from("questions").select("id").eq("id", changed.id)).data).toEqual([]);
    }
    expect((await boss.db.schema("catalog").from("questions").select("id").eq("id", changed.id)).data).toHaveLength(1);
    // 레슨에 붙은 확인 문항은 멤버에게 보인다 (게시 레슨)
    expect((await member.db.schema("catalog").from("questions").select("id").eq("id", keep.id)).data).toHaveLength(1);
    // 같은 문서를 또 넣으면 문항은 그대로, version 만 오른다
    const again = await imp(boss.db, { unit: u2, title: "새 제목", body: "## 가\n하나만", pages: 1, questions: [q("남길 문항", 1, { explanation: "새 해설" }), q("바뀐 문항 문장", 2), q("새로 추가")] });
    expect(again.data).toMatchObject({ version: 3, checks: { add: 0, keep: 3, detach: 0, delete: 0 } });
  });

  it("선지 경계만 다른 재반입도 keep 으로 보지 않는다 (선지 글에 '|' 가 있어도 구조로 비교)", async () => {
    const u3 = await mkUnit(restricted, `경계 단원 ${tag}`);
    const choices = (texts: string[]) => texts.map((text, i) => ({ ord: i + 1, text, explanation: null }));
    const mk = (texts: string[]) => ({ ...q("경계 문항"), choices: choices(texts) });
    const first = await imp(boss.db, { unit: u3, questions: [mk(["A|B", "C", "D", "E"])] });
    const id = (first.data as { lesson_id: string }).lesson_id;
    const same = await imp(boss.db, { unit: u3, questions: [mk(["A|B", "C", "D", "E"])], dry: true });
    expect(same.data).toMatchObject({ checks: { add: 0, keep: 1, detach: 0, delete: 1 - 1 } });
    const moved = await imp(boss.db, { unit: u3, questions: [mk(["A", "B|C", "D", "E"])] });
    expect(moved.error).toBeNull();
    expect(moved.data).toMatchObject({ checks: { add: 1, keep: 0, delete: 1 } });
    const cs = await admin.schema("catalog").from("choices").select("text, ord, question_id").in("question_id", (await checksOf(id)).map((x) => x.id)).order("ord");
    expect(cs.data!.map((c) => c.text)).toEqual(["A", "B|C", "D", "E"]);
  });

  it("답한 퀴즈 세션에만 들어 있는 문항도 재반입에서 지워지지 않고 떼기만 한다, 진도 자르기 함수는 로그인 사용자가 못 부른다", async () => {
    const u = await mkUnit(restricted, `세션 단원 ${tag}`);
    const first = await imp(boss.db, { unit: u, questions: [q("세션에만 있는 문항")] });
    const id = (first.data as { lesson_id: string }).lesson_id;
    const [only] = await checksOf(id);
    await admin.schema("learning").from("quiz_sessions").insert({ user_id: member.id, subject_id: restricted, question_ids: [only.id], answers: { [only.id]: { selectedOrds: [1] } } });
    const again = await imp(boss.db, { unit: u, questions: [q("다른 문항")] });
    expect(again.data).toMatchObject({ checks: { add: 1, detach: 1, delete: 0 } });
    expect((await admin.schema("catalog").from("questions").select("lesson_id").eq("id", only.id).single()).data?.lesson_id).toBeNull();

    // 답 0개 세션(열기만 함·시간만 저장)에만 든 문항은 사용으로 보지 않고 지운다 (주소 4/4)
    const [added] = await checksOf(id);
    // 여러 행을 한 번에 넣을 때 빠진 칸은 기본값이 아니라 null 이 된다(PostgREST) → 모든 행에 answers 를 적고 오류를 확인한다
    const emptySessions = await admin.schema("learning").from("quiz_sessions").insert([
      { user_id: member.id, subject_id: restricted, question_ids: [added.id], answers: {} },
      { user_id: member.id, subject_id: restricted, question_ids: [added.id], answers: { [added.id]: { selectedOrds: [], confused: false, elapsedSec: 12 } } },
    ]);
    expect(emptySessions.error).toBeNull();
    const third = await imp(boss.db, { unit: u, questions: [q("셋째 문항")] });
    expect(third.data).toMatchObject({ checks: { add: 1, detach: 0, delete: 1 } });
    expect((await admin.schema("catalog").from("questions").select("id").eq("id", added.id)).data).toEqual([]);
    for (const who of [boss, member]) {
      expect((await who.db.schema("learning").rpc("trim_lesson_progress", { p_lesson: id, p_page_count: 1 })).error).not.toBeNull();
    }
    expect((await anon().schema("learning").rpc("trim_lesson_progress", { p_lesson: id, p_page_count: 1 })).error).not.toBeNull();
    expect((await admin.schema("learning").rpc("trim_lesson_progress", { p_lesson: id, p_page_count: 1 })).error).toBeNull();
  });

  it("개인 과목 주인은 자기 과목에 넣을 수 있고 초안 상태로도 넣는다", async () => {
    const r = await imp(owner.db, { subject: personal, unit: personalUnit, status: "draft", questions: [q("내 확인")] });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ action: "create", version: 1 });
    const id = (r.data as { lesson_id: string }).lesson_id;
    expect((await owner.db.schema("catalog").from("questions").select("id").eq("lesson_id", id)).data).toHaveLength(1);
    expect((await boss.db.schema("catalog").from("questions").select("id").eq("lesson_id", id)).data).toEqual([]);
  });

  it("검증: 정답 없는 문항·선지 수·쪽 수·상태는 거부된다", async () => {
    const u = await mkUnit(restricted, `검증 단원 ${tag}`);
    const bad = (extra: Record<string, unknown>) => imp(boss.db, { unit: u, questions: [{ ...q("검증"), ...extra }] });
    expect((await bad({ correct_choice: null })).error?.code).toBe("22023");
    expect((await bad({ correct_choice: 9 })).error?.code).toBe("22023");
    expect((await bad({ choices: [{ ord: 1, text: "a" }] })).error?.code).toBe("22023");
    expect((await bad({ prompt: " " })).error?.code).toBe("22023");
    expect((await imp(boss.db, { unit: u, pages: 0 })).error?.code).toBe("22023");
    expect((await imp(boss.db, { unit: u, status: "x" })).error?.code).toBe("22023");
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("unit_id", u)).data).toEqual([]);
  });

  it("version 은 클라이언트가 직접 못 바꾼다 (insert·update), service_role 은 가능", async () => {
    const u = await mkUnit(personal, `버전 단원 ${tag}`);
    const o = owner.db.schema("curriculum");
    expect((await o.from("lessons").insert({ subject_id: personal, unit_id: u, title: "v", version: 7 })).error?.code).toBe("42501");
    const ins = await o.from("lessons").insert({ subject_id: personal, unit_id: u, title: "v" }).select("id, version").single();
    expect(ins.data?.version).toBe(1);
    expect((await o.from("lessons").update({ version: 99 }).eq("id", ins.data!.id)).error?.code).toBe("42501");
    expect((await o.from("lessons").update({ title: "제목만" }).eq("id", ins.data!.id)).error).toBeNull(); // 같은 값 version 은 통과
    expect((await admin.schema("curriculum").from("lessons").update({ version: 5 }).eq("id", ins.data!.id)).error).toBeNull();
  });

  it("내보내기용 lesson_checks 는 호출자 권한으로 읽는다", async () => {
    const asBoss = await boss.db.schema("curriculum").rpc("lesson_checks", { p_subject: restricted });
    expect(asBoss.error).toBeNull();
    expect(asBoss.data!.length).toBeGreaterThan(0);
    expect(asBoss.data![0].question).toMatchObject({ prompt: expect.any(String), correct_choice: expect.any(Number) });
    const asOutsider = await outsider.db.schema("curriculum").rpc("lesson_checks", { p_subject: restricted });
    expect(asOutsider.data).toEqual([]);
  });

  it("게스트용 요약 읽기: 공개 과목의 게시 요약만 anon 에게 준다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const { error } = await admin.schema("curriculum").from("summaries").insert([
      { subject_id: pub.id, body: { conclusion: `공개 결론 ${tag}` }, status: "published" },
      { subject_id: restricted, body: { conclusion: `제한 결론 ${tag}` }, status: "published" },
    ]);
    expect(error).toBeNull();
    const ok = await anon().schema("curriculum").rpc("guest_summaries", { p_subject: pub.id });
    expect(ok.error).toBeNull();
    expect(ok.data).toHaveLength(1);
    const draftOnly = await tempSubject("public"); cleanups.push(draftOnly.cleanup);
    await admin.schema("curriculum").from("summaries").insert({ subject_id: draftOnly.id, body: { conclusion: "초안" }, status: "draft" });
    expect((await anon().schema("curriculum").rpc("guest_summaries", { p_subject: draftOnly.id })).data).toEqual([]);
    const hidden = await anon().schema("curriculum").rpc("guest_summaries", { p_subject: restricted });
    expect(hidden.data).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain(`제한 결론 ${tag}`);
  });
});
