import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { subjectRepo } from "@/contexts/catalog/infrastructure/supabase/subject.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

const stamp = `${Date.now()}`;
const admin = serviceDb();
const created: string[] = [];

afterAll(async () => {
  if (created.length) await admin.schema("catalog").from("subjects").delete().in("id", created);
});

const anonDb = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

describe("개인 과목 (ensure_personal_subject, UG1)", () => {
  it("만들고, 두 번 불러도 같은 id, 소유자만 읽는다(회원·관리자·anon 0행), 타인은 can_read false", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    const b = await userDb(`pa-b-${stamp}@test.local`);
    const adm = await userDb(`pa-adm-${stamp}@test.local`, undefined, { admin: true });
    try {
      const r1 = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      expect(r1.error).toBeNull();
      const id = r1.data as string;
      created.push(id);
      const r2 = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      expect(r2.data).toBe(id);

      const mine = await a.db.schema("catalog").from("subjects").select("id, name, visibility, owner_id").eq("id", id);
      expect(mine.data).toEqual([{ id, name: `내 문항 · ${base.name}`, visibility: "personal", owner_id: a.id }]);

      for (const who of [b.db, adm.db, anonDb()]) {
        const { data } = await who.schema("catalog").from("subjects").select("id").eq("id", id);
        expect(data).toEqual([]);
      }
      const { data: all } = await adm.db.schema("catalog").from("subjects").select("id").eq("visibility", "personal");
      expect(all).toEqual([]);

      const canB = await b.db.schema("access").rpc("can_read_subject", { sid: id });
      expect(canB.data).toBe(false);
      const canA = await a.db.schema("access").rpc("can_read_subject", { sid: id });
      expect(canA.data).toBe(true);

      // 사용자·관리자는 직접 쓸 수 없다
      const ins = await a.db.schema("catalog").from("subjects").insert({ name: "x", visibility: "personal", owner_id: a.id });
      expect(ins.error).not.toBeNull();
      const del = await adm.db.schema("catalog").from("subjects").delete().eq("id", id).select("id");
      expect(del.data ?? []).toEqual([]);
    } finally {
      await base.cleanup();
    }
  });

  it("읽을 수 없는 비공개 과목이면 subject_not_readable, anon 은 42501", async () => {
    const hidden = await tempSubject("restricted");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    try {
      const r = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: hidden.id });
      expect(r.error?.message).toContain("subject_not_readable");
      const an = await anonDb().schema("catalog").rpc("ensure_personal_subject", { p_base: hidden.id });
      expect(an.error?.code).toBe("42501");
    } finally {
      await hidden.cleanup();
    }
  });

  it("같은 이름 개인 과목을 A·B 가 각각 가진다", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    const b = await userDb(`pa-b-${stamp}@test.local`);
    try {
      const ra = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      const rb = await b.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      expect(ra.error).toBeNull();
      expect(rb.error).toBeNull();
      created.push(ra.data as string, rb.data as string);
      expect(ra.data).not.toBe(rb.data);
    } finally {
      await base.cleanup();
    }
  });

  it("동시 5회 호출에 1개만 생기고, 한도(20)를 넘으면 personal_subject_limit", async () => {
    const base = await tempSubject("public");
    const c = await userDb(`pa-c-${stamp}@test.local`);
    try {
      const rs = await Promise.all(Array.from({ length: 5 }, () => c.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })));
      expect(rs.every((r) => !r.error)).toBe(true);
      expect(new Set(rs.map((r) => r.data)).size).toBe(1);
      created.push(rs[0].data as string);

      const bases = await Promise.all(Array.from({ length: 20 }, () => tempSubject("public")));
      try {
        let lastErr: string | undefined;
        for (const bs of bases) {
          const r = await c.db.schema("catalog").rpc("ensure_personal_subject", { p_base: bs.id });
          if (r.data) created.push(r.data as string);
          lastErr = r.error?.message;
        }
        expect(lastErr).toContain("personal_subject_limit");
      } finally {
        await Promise.all(bases.map((x) => x.cleanup()));
      }
    } finally {
      await base.cleanup();
    }
  });

  it("개인의 개인은 base_is_personal, 원 과목 이름을 바꿔도 같은 id", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    try {
      const r1 = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      const id = r1.data as string;
      created.push(id);
      const nested = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: id });
      expect(nested.error?.message).toContain("base_is_personal");
      await admin.schema("catalog").from("subjects").update({ name: `${base.name}_renamed` }).eq("id", base.id);
      const r2 = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
      expect(r2.data).toBe(id);
    } finally {
      await base.cleanup();
    }
  });

  it("관리자의 멤버십 우회가 막힌다 (정책 거부, service role 로 넣어도 0행)", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    const adm = await userDb(`pa-adm-${stamp}@test.local`, undefined, { admin: true });
    try {
      const id = (await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })).data as string;
      created.push(id);
      const ins = await adm.db.schema("access").from("subject_members").insert({ subject_id: id, user_id: adm.id });
      expect(ins.error).not.toBeNull();
      await admin.schema("access").from("subject_members").insert({ subject_id: id, user_id: adm.id });
      const { data } = await adm.db.schema("catalog").from("subjects").select("id").eq("id", id);
      expect(data).toEqual([]);
      const can = await adm.db.schema("access").rpc("can_read_subject", { sid: id });
      expect(can.data).toBe(false);
    } finally {
      await base.cleanup();
    }
  });

  it("쓰기 경계: 관리자·소유자 update/delete 0행, 불일치 insert 는 check, 관리자 기존 과목 변경·exam_only 원 과목은 그대로", async () => {
    const base = await tempSubject("public");
    const exam = await tempSubject("public");
    await admin.schema("catalog").from("subjects").update({ exam_only: true }).eq("id", exam.id);
    const a = await userDb(`pa-a-${stamp}@test.local`);
    const adm = await userDb(`pa-adm-${stamp}@test.local`, undefined, { admin: true });
    try {
      const id = (await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })).data as string;
      created.push(id);
      const au = await adm.db.schema("catalog").from("subjects").update({ name: "hijack" }).eq("id", id).select("id");
      expect(au.data ?? []).toEqual([]);
      const ou = await a.db.schema("catalog").from("subjects").update({ name: "mine" }).eq("id", id).select("id");
      expect(ou.data ?? []).toEqual([]);
      const od = await a.db.schema("catalog").from("subjects").delete().eq("id", id).select("id");
      expect(od.data ?? []).toEqual([]);
      const { data: still } = await admin.schema("catalog").from("subjects").select("name").eq("id", id).single();
      expect(still?.name).toBe(`내 문항 · ${base.name}`);

      const bad1 = await admin.schema("catalog").from("subjects").insert({ name: `bad1_${stamp}`, visibility: "personal" });
      expect(bad1.error).not.toBeNull();
      const bad2 = await admin.schema("catalog").from("subjects").insert({ name: `bad2_${stamp}`, visibility: "public", owner_id: a.id });
      expect(bad2.error).not.toBeNull();

      const vis = await adm.db.schema("catalog").from("subjects").update({ visibility: "restricted" }).eq("id", base.id).select("id");
      expect(vis.data).toHaveLength(1);

      const fromExam = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: exam.id });
      expect(fromExam.error).toBeNull();
      created.push(fromExam.data as string);
    } finally {
      await base.cleanup();
      await exam.cleanup();
    }
  });

  it("관리자 B 는 A 의 개인 과목 하위 콘텐츠를 못 읽고, 반입도 거부된다. 공개 과목 관리는 그대로", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-adm-a-${stamp}@test.local`, undefined, { admin: true });
    const b = await userDb(`pa-adm-${stamp}@test.local`, undefined, { admin: true });
    const cat = admin.schema("catalog");
    try {
      const id = (await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })).data as string;
      created.push(id);
      const u = await cat.from("units").insert({ subject_id: id, title: "단원" }).select("id").single();
      expect(u.error).toBeNull();
      const st = await cat.from("question_sets").insert({ subject_id: id, title: "세트" }).select("id").single();
      expect(st.error).toBeNull();
      const q = await cat.from("questions").insert({ subject_id: id, set_id: st.data!.id, unit_id: u.data!.id, prompt: "문항", correct_choice: 1 }).select("id").single();
      expect(q.error).toBeNull();
      const c = await cat.from("choices").insert({ question_id: q.data!.id, ord: 1, text: "선지" });
      expect(c.error).toBeNull();

      for (const who of [b.db, a.db]) {
        const n = who === b.db ? 0 : 1;
        const sc = who.schema("catalog");
        expect((await sc.from("units").select("id").eq("subject_id", id)).data).toHaveLength(n);
        expect((await sc.from("questions").select("id").eq("subject_id", id)).data).toHaveLength(n);
        expect((await sc.from("choices").select("question_id").eq("question_id", q.data!.id)).data).toHaveLength(n);
        expect((await sc.from("question_sets").select("id").eq("subject_id", id)).data).toHaveLength(n);
      }

      const payload = Buffer.from(JSON.stringify({ subject_id: id, inserts: [] })).toString("base64");
      const imp = await b.db.schema("catalog").rpc("apply_import", { p_payload: payload });
      expect(imp.error?.message).toContain("personal_subject_not_allowed");
      const impA = await a.db.schema("catalog").rpc("apply_import", { p_payload: payload });
      expect(impA.error?.message).toContain("personal_subject_not_allowed");

      // 공개 과목 관리는 그대로
      const okU = await b.db.schema("catalog").from("units").insert({ subject_id: base.id, title: "공개 단원" }).select("id");
      expect(okU.error).toBeNull();
      expect(okU.data).toHaveLength(1);
      const okImp = await b.db.schema("catalog").rpc("apply_import", { p_payload: Buffer.from(JSON.stringify({ subject_id: base.id, inserts: [] })).toString("base64") });
      expect(okImp.error?.message ?? "").not.toContain("personal_subject_not_allowed");
    } finally {
      await base.cleanup();
    }
  });

  it("이름 조회(byName)는 개인 과목을 돌려주지 않는다", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    try {
      const id = (await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })).data as string;
      created.push(id);
      const repo = subjectRepo(admin);
      expect(await repo.byName(`내 문항 · ${base.name}`)).toBeNull();
      expect((await repo.byName(base.name))?.id).toBe(base.id);
    } finally {
      await base.cleanup();
    }
  });

  it("반입: 다른 과목 세트 id 는 예외, 다른 과목 문항 덮어쓰기는 거부", async () => {
    const s1 = await tempSubject("public");
    const s2 = await tempSubject("public");
    const cat = admin.schema("catalog");
    try {
      const set2 = await cat.from("question_sets").insert({ subject_id: s2.id, title: "다른 세트" }).select("id").single();
      const q2 = await cat.from("questions").insert({ subject_id: s2.id, set_id: set2.data!.id, prompt: "원문", correct_choice: 1 }).select("id").single();
      expect(q2.error).toBeNull();
      const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
      const choices = [1, 2, 3, 4].map((ord) => ({ ord, text: `선지${ord}` }));
      const r1 = await admin.schema("catalog").rpc("apply_import", { p_payload: b64({ subject_id: s1.id, set: { id: set2.data!.id }, inserts: [{ prompt: "새", correct_choice: 1, choices }] }) });
      expect(r1.error?.message).toContain("set_not_in_subject");
      const r2 = await admin.schema("catalog").rpc("apply_import", { p_payload: b64({ subject_id: s1.id, updates: [{ id: q2.data!.id, prompt: "바꿈", correct_choice: 1, choices }] }) });
      expect(r2.error).not.toBeNull();
      const { data } = await cat.from("questions").select("subject_id, prompt").eq("id", q2.data!.id).single();
      expect(data).toEqual({ subject_id: s2.id, prompt: "원문" });
    } finally {
      await s1.cleanup();
      await s2.cleanup();
    }
  });

  it("개인 과목의 묶음은 shared 로 바꿀 수 없고 이름 수정은 된다", async () => {
    const base = await tempSubject("public");
    const a = await userDb(`pa-a-${stamp}@test.local`);
    try {
      const id = (await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id })).data as string;
      created.push(id);
      const col = await a.db.schema("catalog").from("collections").insert({ subject_id: id, title: "묶음", scope: "private", created_by: a.id }).select("id").single();
      expect(col.error).toBeNull();
      const rename = await a.db.schema("catalog").from("collections").update({ title: "새 이름" }).eq("id", col.data!.id).select("id");
      expect(rename.data).toHaveLength(1);
      const share = await a.db.schema("catalog").from("collections").update({ scope: "shared" }).eq("id", col.data!.id).select("id");
      expect(share.error !== null || (share.data ?? []).length === 0).toBe(true);
    } finally {
      await base.cleanup();
    }
  });
});
