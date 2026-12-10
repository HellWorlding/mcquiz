/** 개인 과목 자료·조각 쓰기(사용자 생성 30/40, UG1): 소유자만 넣고 지운다, 타인·공개 과목 거부, 관리자도 0행, 상한 */
import { afterAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";

const stamp = `${Date.now()}`;
const svc = serviceDb();
const subjects: string[] = [];

afterAll(async () => {
  if (subjects.length) await svc.schema("catalog").from("subjects").delete().in("id", subjects);
});

async function personalFor(owner: { id: string }) {
  const { data, error } = await svc.schema("catalog").from("subjects")
    .insert({ name: `__ps_${stamp}_${Math.random().toString(36).slice(2, 6)}`, visibility: "personal", owner_id: owner.id }).select("id").single();
  if (error) throw error;
  subjects.push(data.id);
  return data.id;
}

describe("개인 자료 쓰기 (UG1)", () => {
  it("소유자는 자기 개인 과목에 자료·조각을 넣고, 자료를 지우면 조각도 지워진다", async () => {
    const a = await userDb(`ps-a-${stamp}@test.local`);
    const sid = await personalFor(a);
    const k = a.db.schema("knowledge");
    const src = await k.from("sources").insert({ subject_id: sid, title: "내 노트", content: "본문", kind: "note" }).select("id").single();
    expect(src.error).toBeNull();
    const ch = await k.from("chunks").insert([{ source_id: src.data!.id, subject_id: sid, ord: 1, content: "본문" }, { source_id: src.data!.id, subject_id: sid, ord: 2, content: "둘" }]);
    expect(ch.error).toBeNull();
    expect((await k.from("chunks").select("id").eq("subject_id", sid)).data).toHaveLength(2);
    expect((await k.from("sources").delete().eq("id", src.data!.id)).error).toBeNull();
    expect((await svc.schema("knowledge").from("chunks").select("id").eq("subject_id", sid)).data).toEqual([]);
  });

  it("타인·관리자는 개인 과목에 쓰지 못하고 읽지도 못한다", async () => {
    const a = await userDb(`ps-a2-${stamp}@test.local`);
    const b = await userDb(`ps-b2-${stamp}@test.local`);
    const adm = await userDb(`ps-adm2-${stamp}@test.local`, undefined, { admin: true });
    const sid = await personalFor(a);
    const mine = await a.db.schema("knowledge").from("sources").insert({ subject_id: sid, title: "t", content: "c" }).select("id").single();
    expect(mine.error).toBeNull();
    for (const who of [b, adm]) {
      const k = who.db.schema("knowledge");
      expect((await k.from("sources").insert({ subject_id: sid, title: "x", content: "x" })).error).not.toBeNull();
      expect((await k.from("chunks").insert({ source_id: mine.data!.id, subject_id: sid, ord: 1, content: "x" })).error).not.toBeNull();
      expect((await k.from("sources").select("id").eq("subject_id", sid)).data).toEqual([]);
      await k.from("sources").delete().eq("id", mine.data!.id);
    }
    expect((await svc.schema("knowledge").from("sources").select("id").eq("id", mine.data!.id)).data).toHaveLength(1);
    const all = await adm.db.schema("knowledge").from("sources").select("id").eq("subject_id", sid);
    expect(all.data).toEqual([]);
  });

  it("공개·제한 과목에는 일반 회원이 쓸 수 없다. 남의 자료에 내 과목 조각을 달 수 없다", async () => {
    const a = await userDb(`ps-a3-${stamp}@test.local`);
    const pub = await tempSubject("public");
    const res = await tempSubject("restricted");
    try {
      for (const s of [pub, res]) {
        const r = await a.db.schema("knowledge").from("sources").insert({ subject_id: s.id, title: "x", content: "x" });
        expect(r.error).not.toBeNull();
      }
      const pubSrc = await svc.schema("knowledge").from("sources").insert({ subject_id: pub.id, title: "공개", content: "c" }).select("id").single();
      const sid = await personalFor(a);
      const attach = await a.db.schema("knowledge").from("chunks").insert({ source_id: pubSrc.data!.id, subject_id: sid, ord: 1, content: "c" });
      expect(attach.error).not.toBeNull();
      const chunkPub = await a.db.schema("knowledge").from("chunks").insert({ source_id: pubSrc.data!.id, subject_id: pub.id, ord: 1, content: "c" });
      expect(chunkPub.error).not.toBeNull();
    } finally {
      await pub.cleanup();
      await res.cleanup();
    }
  });

  it("소유자 삭제(회원 탈퇴 상당: 개인 과목 삭제) 시 자료·조각이 함께 지워진다", async () => {
    const a = await userDb(`ps-a4-${stamp}@test.local`);
    const sid = await personalFor(a);
    const src = await a.db.schema("knowledge").from("sources").insert({ subject_id: sid, title: "t", content: "c" }).select("id").single();
    await a.db.schema("knowledge").from("chunks").insert({ source_id: src.data!.id, subject_id: sid, ord: 1, content: "c" });
    await svc.schema("catalog").from("subjects").delete().eq("id", sid);
    expect((await svc.schema("knowledge").from("sources").select("id").eq("subject_id", sid)).data).toEqual([]);
    expect((await svc.schema("knowledge").from("chunks").select("id").eq("subject_id", sid)).data).toEqual([]);
  });

  it("상한: 자료 한 건 글자·자료 수·조각 크기를 넘으면 거부한다", async () => {
    const a = await userDb(`ps-a5-${stamp}@test.local`);
    const sid = await personalFor(a);
    const k = a.db.schema("knowledge");
    const big = await k.from("sources").insert({ subject_id: sid, title: "big", content: "가".repeat(2_000_001) });
    expect(big.error?.message).toContain("personal_source_too_large");
    const ok = await k.from("sources").insert({ subject_id: sid, title: "ok", content: "가".repeat(2_000_000) }).select("id").single();
    expect(ok.error).toBeNull();
    const bigChunk = await k.from("chunks").insert({ source_id: ok.data!.id, subject_id: sid, ord: 1, content: "가".repeat(4001) });
    expect(bigChunk.error?.message).toContain("personal_chunk_too_large");
    // 글자 합 600만: 이미 200만 → 두 건 더 200만씩 = 600만 통과, 한 건 더 거부
    for (let i = 0; i < 2; i++) expect((await k.from("sources").insert({ subject_id: sid, title: `m${i}`, content: "나".repeat(2_000_000) })).error).toBeNull();
    expect((await k.from("sources").insert({ subject_id: sid, title: "over", content: "다" })).error?.message).toContain("personal_source_chars_limit");
    // 자료 수 30: 글자 합을 비우고 작은 자료로 채운다
    await k.from("sources").delete().eq("subject_id", sid);
    const rows = Array.from({ length: 30 }, (_, i) => ({ subject_id: sid, title: `s${i}`, content: "c" }));
    expect((await k.from("sources").insert(rows)).error).toBeNull();
    expect((await k.from("sources").insert({ subject_id: sid, title: "31", content: "c" })).error?.message).toContain("personal_source_count_limit");
  });

  it("공개 과목 자료는 관리자 경로 그대로 쓰인다(상한 없음)", async () => {
    const adm = await userDb(`ps-adm6-${stamp}@test.local`, undefined, { admin: true });
    const pub = await tempSubject("public");
    try {
      const r = await adm.db.schema("knowledge").from("sources").insert({ subject_id: pub.id, title: "관리", content: "가".repeat(2_500_000) });
      expect(r.error).toBeNull();
    } finally {
      await pub.cleanup();
    }
  });
});
