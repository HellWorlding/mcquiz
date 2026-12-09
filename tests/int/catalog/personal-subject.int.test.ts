import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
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
});
