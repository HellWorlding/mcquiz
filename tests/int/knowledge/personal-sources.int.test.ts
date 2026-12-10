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

  it("동시 삽입도 자료 수 상한을 넘지 못한다(사용자 단위 잠금)", async () => {
    const a = await userDb(`ps-a7-${stamp}@test.local`);
    const sid = await personalFor(a);
    const k = a.db.schema("knowledge");
    expect((await k.from("sources").insert(Array.from({ length: 28 }, (_, i) => ({ subject_id: sid, title: `s${i}`, content: "c" })))).error).toBeNull();
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => k.from("sources").insert({ subject_id: sid, title: `p${i}`, content: "c" })));
    expect(rs.filter((r) => !r.error)).toHaveLength(2);
    expect((await svc.schema("knowledge").from("sources").select("id").eq("subject_id", sid)).data).toHaveLength(30);
  });

  it("조각: 글자 합·행 수 상한, 빈 본문, 긴 heading, unit_id 지정, 교차 부착, 임베딩 열 쓰기를 거부한다", async () => {
    const a = await userDb(`ps-a8-${stamp}@test.local`);
    const b = await userDb(`ps-b8-${stamp}@test.local`);
    const sid = await personalFor(a);
    const sidB = await personalFor(b);
    const k = a.db.schema("knowledge");
    const src = await k.from("sources").insert({ subject_id: sid, title: "t", content: "c" }).select("id").single();
    const srcB = await b.db.schema("knowledge").from("sources").insert({ subject_id: sidB, title: "t", content: "c" }).select("id").single();
    const id = src.data!.id;
    const ch = (o: Record<string, unknown> = {}) => ({ source_id: id, subject_id: sid, ord: 1, content: "c", ...o });
    expect((await k.from("chunks").insert(ch({ content: "  " }))).error?.message).toContain("personal_chunk_empty");
    expect((await k.from("chunks").insert(ch({ heading: "h".repeat(501) }))).error?.message).toContain("personal_chunk_meta_too_large");
    expect((await k.from("sources").insert({ subject_id: sid, title: "t".repeat(201), content: "c" })).error?.message).toContain("personal_source_meta_too_large");
    expect((await k.from("sources").insert({ subject_id: sid, title: "t", content: " " })).error?.message).toContain("personal_source_empty");
    const unit = await svc.schema("catalog").from("units").insert({ subject_id: sid, no: 1, title: "u" }).select("id").single();
    expect((await k.from("chunks").insert(ch({ unit_id: unit.data!.id }))).error).not.toBeNull();
    expect((await k.from("sources").insert({ subject_id: sid, title: "t", content: "c", unit_id: unit.data!.id })).error).not.toBeNull();
    // 교차 부착: 남의 자료에 내 과목 조각, 내 자료에 남의 과목 조각
    expect((await k.from("chunks").insert(ch({ source_id: srcB.data!.id }))).error).not.toBeNull();
    expect((await k.from("chunks").insert(ch({ subject_id: sidB }))).error).not.toBeNull();
    // 임베딩 열은 소유자가 쓸 수 없다
    expect((await k.from("chunks").insert(ch({ embedding_model: "m" }))).error).not.toBeNull();
    expect((await k.from("chunks").insert(ch({ embedded_at: new Date().toISOString() }))).error).not.toBeNull();
    expect((await k.from("chunks").insert(ch({ embedding: `[${Array(3072).fill(0).join(",")}]` as never }))).error).not.toBeNull();
    // 행 수 6000: 서비스 키로 채운 뒤 소유자 삽입 거부
    const rows = Array.from({ length: 6000 }, (_, i) => ({ source_id: id, subject_id: sid, ord: i + 1, content: "c" }));
    for (let i = 0; i < rows.length; i += 2000) expect((await svc.schema("knowledge").from("chunks").insert(rows.slice(i, i + 2000))).error).toBeNull();
    expect((await k.from("chunks").insert(ch({ ord: 9999 }))).error?.message).toContain("personal_chunk_count_limit");
    // 글자 합 1200만: 행을 비우고 4000자 3001개
    await svc.schema("knowledge").from("chunks").delete().eq("subject_id", sid);
    const fat = Array.from({ length: 3001 }, (_, i) => ({ source_id: id, subject_id: sid, ord: i + 1, content: "가".repeat(4000) }));
    let err: string | undefined;
    for (let i = 0; i < fat.length && !err; i += 500) err = (await k.from("chunks").insert(fat.slice(i, i + 500))).error?.message;
    expect(err).toContain("personal_chunk_chars_limit");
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
