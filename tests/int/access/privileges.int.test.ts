import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const ZERO = "00000000-0000-0000-0000-000000000000";

describe("권한 보강 (기술 부채 B1: 비로그인 표 권한·정의자 함수)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups) await c(); });

  it("anon 은 개인 숨기기 표를 읽지도 쓰지도 못한다 (표 권한 없음)", async () => {
    const a = anon();
    const read = await a.schema("learning").from("hidden_items").select("kind").limit(1);
    expect(read.error?.message ?? "").toMatch(/permission denied/i);
    const write = await a.schema("learning").from("hidden_items").insert({ user_id: ZERO, kind: "unit", target_id: ZERO });
    expect(write.error?.message ?? "").toMatch(/permission denied/i);
    expect(sql("select has_table_privilege('anon', 'learning.hidden_items', 'select,insert,update,delete')").rows).toEqual(["f"]);
  });

  it("비로그인 경로의 표·함수는 그대로 동작한다 (공개 과목 읽기·게스트 함수·묶음 0행)", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const admin = serviceDb();
    const { data: set } = await admin.schema("catalog").from("question_sets").insert({ subject_id: pub.id, title: "t" }).select("id").single();
    const { error: qErr } = await admin.schema("catalog").from("questions").insert({ subject_id: pub.id, set_id: set!.id, ord: 1, prompt: "p", choice_count: 4, correct_choice: 1 });
    if (qErr) throw qErr;
    const a = anon();
    expect((await a.schema("catalog").from("subjects").select("id").eq("id", pub.id)).data).toHaveLength(1);
    expect((await a.schema("catalog").from("questions").select("id").eq("subject_id", pub.id)).data).toHaveLength(1);
    const overview = await a.schema("catalog").rpc("guest_mode_overview");
    expect(overview.error).toBeNull();
    expect(overview.data?.some((r) => r.subject_id === pub.id && r.mode === "practice")).toBe(true);
    const summaries = await a.schema("curriculum").rpc("guest_summaries", { p_subject: pub.id });
    expect(summaries.error).toBeNull();
    expect((await a.schema("catalog").rpc("question_counts_by_unit", { p_subject: pub.id })).error).toBeNull();
    expect((await a.schema("catalog").rpc("unit_subtree", { root_ids: [] })).error).toBeNull();
    // 게스트 /quiz?collection= 경로: 오류가 아니라 0행 (표 권한을 회수하지 않은 이유)
    const cols = await a.schema("catalog").from("collections").select("id").limit(1);
    expect(cols.error).toBeNull();
    expect(cols.data).toEqual([]);
    const items = await a.schema("catalog").from("collection_items").select("question_id").limit(1);
    expect(items.error).toBeNull();
    expect(items.data).toEqual([]);
  });

  it("트리거 전용 함수 access.handle_new_user 는 로그인 사용자·anon 이 직접 부를 수 없다", async () => {
    const u = await userDb("int-member@example.com");
    const asUser = sql("select access.handle_new_user()", u.id, "authenticated");
    expect(asUser.code).toBe("42501");
    const asAnon = sql("select access.handle_new_user()", ZERO, "anon");
    expect(asAnon.code).toBe("42501");
    expect(sql("select has_function_privilege('authenticated', 'access.handle_new_user()', 'execute') or has_function_privilege('anon', 'access.handle_new_user()', 'execute')").rows).toEqual(["f"]);
  });

  it("회원가입 트리거는 여전히 프로필을 만든다", async () => {
    const email = `int-signup-${Date.now()}@example.com`;
    const { data, error } = await anon().auth.signUp({ email, password: "test-password-123", options: { data: { display_name: "새사람" } } });
    if (error) throw error;
    const id = data.user!.id;
    cleanups.push(async () => void (await serviceDb().auth.admin.deleteUser(id)));
    const { data: profile } = await serviceDb().schema("access").from("profiles").select("email, display_name, is_admin").eq("id", id).single();
    expect(profile).toEqual({ email, display_name: "새사람", is_admin: false });
  });

  it("게시판 뷰는 일반 사용자·관리자에게 같은 행·같은 칸(작성자 이름)을 주고 anon 은 못 읽는다", async () => {
    const writer = await userDb("int-member@example.com");
    const member = await userDb("int-other@example.com");
    const boss = await userDb("int-admin@example.com", undefined, { admin: true });
    await serviceDb().schema("access").from("profiles").update({ display_name: "글쓴이" }).eq("id", writer.id);
    const { data: post, error } = await writer.db.schema("community").from("posts").insert({ user_id: writer.id, kind: "idea", title: "t", body: "b" }).select("id").single();
    if (error) throw error;
    cleanups.push(async () => void (await serviceDb().schema("community").from("posts").delete().eq("id", post!.id)));
    const read = async (db: typeof member.db) => (await db.schema("community").from("posts_view").select("*").eq("id", post!.id).single()).data;
    const asMember = await read(member.db);
    const asAdmin = await read(boss.db);
    expect(asMember?.author).toBe("글쓴이");
    expect(asAdmin).toEqual(asMember);
    const asAnon = await anon().schema("community").from("posts_view").select("id").limit(1);
    expect(asAnon.error).not.toBeNull();
    // 정의자 뷰 유지(security_invoker 로 바꾸면 일반 사용자에게 author 가 빈다) — 의도는 뷰 주석에 남겼다
    expect(sql("select reloptions is null from pg_class where oid = 'community.posts_view'::regclass").rows).toEqual(["t"]);
  });
});
