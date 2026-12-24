/**
 * authoring.approve_publish_request (사용자 생성 21/40 수정): 한 트랜잭션 승인·동시 승인·중간 실패 롤백·미리보기 새 열·대상 과목 검증.
 * psql 로 사용자 세션을 흉내 낸다(_psql.ts). 로컬 DB 에 20261210…_authoring_approve_publish_request 가 적용돼 있어야 한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, userDb } from "../helpers";
import { sql, sqlAsync } from "./_psql";

let owner: string, admin: string, other: string;
let personalId: string, pubId: string, examId: string, setId: string;
const tag = `ap${Date.now()}`;
const svc = () => serviceDb().schema("catalog");
const cleanupReq = () => sql(`delete from authoring.publish_requests where owner_id = '${owner}'`);
// 소유자당 대기 5건 상한 때문에 새 요청 전에 이전 테스트의 대기 요청을 치운다(승인된 것은 남긴다)
const req = (set = setId) => (sql(`delete from authoring.publish_requests where owner_id = '${owner}' and status = 'pending'`), reqInsert(set));
const reqInsert = (set: string) => sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${set}', '${owner}') returning id`, owner).rows[0];
// 관리자가 미리보기에서 본 해시(요청 시점 스냅샷)를 함께 넘긴다
const seenHash = (id: string) => sql(`select content_hash from authoring.pending_request_preview('${id}') limit 1`, admin).rows[0] ?? "none";
const approveSql = (id: string, subject = pubId, path = "array['1장','1절']", title = "공개본", hash = seenHash(id)) =>
  `select authoring.approve_publish_request('${id}', '${subject}', ${path}, '${title}', '${hash}')`;
const countPub = (subject = pubId) => sql(`select count(*) from catalog.questions where subject_id = '${subject}'`).rows[0];
const status = (id: string) => sql(`select status from authoring.publish_requests where id = '${id}'`).rows[0];

async function addSet(prompts: string[], extra: Record<string, unknown> = {}) {
  const s = await svc().from("question_sets").insert({ subject_id: personalId, title: `${tag}-${prompts[0]}` }).select("id").single();
  if (s.error) throw s.error;
  for (const [i, prompt] of prompts.entries()) {
    const q = await svc().from("questions").insert({ subject_id: personalId, set_id: s.data.id, prompt, ord: i + 1, correct_choice: 1, hint: "힌트", difficulty: "medium", tags: ["변형"], ...extra }).select("id").single();
    if (q.error) throw q.error;
    const c = await svc().from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.data.id, ord, text: `c${ord}`, explanation: `e${ord}` })));
    if (c.error) throw c.error;
  }
  return s.data.id as string;
}

beforeAll(async () => {
  owner = (await userDb("apprv-owner@test.local")).id;
  other = (await userDb("apprv-other@test.local")).id;
  admin = (await userDb("apprv-admin@test.local", undefined, { admin: true })).id;
  const mk = async (name: string, visibility: string, extra: Record<string, unknown> = {}) => {
    const r = await svc().from("subjects").insert({ name: `__${name}_${tag}`, visibility, ...extra }).select("id").single();
    if (r.error) throw r.error;
    return r.data.id as string;
  };
  personalId = await mk("apprv_personal", "personal", { owner_id: owner });
  pubId = await mk("apprv_pub", "public");
  examId = await mk("apprv_exam", "public", { exam_only: true });
  setId = await addSet(["변형 질문 하나", "변형 질문 둘"]);
});

afterAll(async () => {
  cleanupReq();
  for (const id of [personalId, pubId, examId]) await svc().from("subjects").delete().eq("id", id);
});

describe("미리보기 새 열", () => {
  it("대기 요청의 미리보기가 hint·difficulty·tags·source_quote 를 돌려준다(관리자만)", async () => {
    const id = req();
    const row = sql(`select hint, difficulty, tags::text, coalesce(source_quote, '-') from authoring.pending_request_preview('${id}') order by ord limit 1`, admin).rows[0];
    expect(row).toBe("힌트|medium|{변형}|-");
    expect(sql(`select count(*) from authoring.pending_request_preview('${id}')`, other).rows[0]).toBe("0");
    cleanupReq();
  });
});

describe("승인 함수", () => {
  it("관리자만, 한 트랜잭션으로: 문항·세트(source_filename null)·단원·태그·난이도·힌트가 들어가고 요청이 승인된다", async () => {
    const id = req();
    expect(sql(approveSql(id), owner).code).toBe("42501");
    expect(sql(approveSql(id), other).code).toBe("42501");
    expect(countPub()).toBe("0");
    const r = sql(approveSql(id), admin);
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.rows[0])).toMatchObject({ inserted: 2, held: 0 });
    expect(countPub()).toBe("2");
    expect(sql(`select count(*) from catalog.question_sets where subject_id = '${pubId}' and source_filename is null and title = '공개본'`).rows[0]).toBe("1");
    expect(sql(`select string_agg(distinct hint || difficulty || tags::text, ',') from catalog.questions where subject_id = '${pubId}'`).rows[0]).toBe("힌트medium{변형}");
    // 승인 함수는 단일 correct_choice 봉투를 보낸다 → 공개본도 옛 열(MA9)과 선지 정답 표시가 원본(정답 1)과 같다 (복수 정답 조각 5 회귀 기준선)
    expect(sql(`select string_agg(q.correct_choice || ':' || (select string_agg(c.ord::text, ',' order by c.ord) from catalog.choices c where c.question_id = q.id and c.is_correct), ',' order by q.ord) from catalog.questions q where q.subject_id = '${pubId}'`).rows[0]).toBe("1:1,1:1");
    expect(sql(`select count(*) from catalog.units where subject_id = '${pubId}' and title in ('1장','1절')`).rows[0]).toBe("2");
    expect(sql(`select status || ':' || (published_set_id is not null)::text || ':' || (reviewed_by = '${admin}')::text from authoring.publish_requests where id = '${id}'`).rows[0]).toBe("approved:true:true");
  });
  it("같은 요청 재승인은 already_reviewed, 같은 내용의 다른 요청은 모두 보류(all_held)되고 대기 유지", async () => {
    const done = sql(`select id from authoring.publish_requests where owner_id = '${owner}' and status = 'approved'`).rows[0];
    expect(sql(approveSql(done), admin).message).toMatch(/already_reviewed/);
    const dupSet = await addSet(["변형 질문 하나", "변형 질문 둘"]);
    const id2 = req(dupSet);
    const r = sql(approveSql(id2), admin);
    expect(r.message).toMatch(/all_held/);
    expect(status(id2)).toBe("pending");
    expect(countPub()).toBe("2");
  });
  it("공백·대소문자만 다른 질문문은 보류하고 나머지만 넣는다", async () => {
    const set = await addSet(["변형  질문   하나", "전혀 새로운 질문"]);
    const id = req(set);
    expect(JSON.parse(sql(approveSql(id, pubId, "array['2장']", "둘째"), admin).rows[0])).toMatchObject({ inserted: 1, held: 1 });
    expect(countPub()).toBe("3");
  });
  it("모의고사 전용·개인 과목 대상은 거부, 아무것도 안 바뀐다", async () => {
    const set = await addSet(["거부 질문"]);
    const id = req(set);
    expect(sql(approveSql(id, examId), admin).message).toMatch(/subject_exam_only/);
    expect(sql(approveSql(id, personalId), admin).message).toMatch(/subject_personal/);
    expect(countPub(examId)).toBe("0");
    expect(status(id)).toBe("pending");
  });
  it("지문형·원문 인용 세트, 잘못된 단원 경로·이름은 거부되고 롤백된다", async () => {
    const passage = await addSet(["> **[지문 A]**\n>\n> 글\n\n물음"]);
    const quote = await addSet(["인용 질문"], { source_quote: "원문 문장" });
    const tagged = await addSet(["태그 질문"], { tags: ["지문A"] });
    const before = countPub();
    // 지문형은 요청 생성 때 트리거가 거부한다(직접 insert 포함). 원문 인용은 승인 때 재검사
    for (const set of [passage, tagged]) {
      sql(`delete from authoring.publish_requests where owner_id = '${owner}' and status = 'pending'`);
      expect(sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${set}', '${owner}')`, owner).message).toBe("passage_set");
    }
    const qid = req(quote);
    expect(sql(approveSql(qid), admin).message).toMatch(/source_quote_set/);
    expect(status(qid)).toBe("pending");
    const id = req(await addSet(["경로 질문"]));
    expect(sql(approveSql(id, pubId, "array['a','b','c']"), admin).message).toMatch(/invalid_unit_path/);
    expect(sql(approveSql(id, pubId, "array[]::text[]"), admin).message).toMatch(/invalid_unit_path/);
    expect(sql(approveSql(id, pubId, "array['a']", "  "), admin).message).toMatch(/invalid_title/);
    expect(countPub()).toBe(before);
    expect(status(id)).toBe("pending");
  });
  it("중간 실패(apply_import 검증 오류)면 문항 0개·단원·세트 없음·요청 pending 유지", async () => {
    // 선지가 1개뿐인 문항은 apply_import 가 거부한다(선지 2~10개) → 앞서 만든 단원도 같은 트랜잭션이라 사라진다
    const bad = await (async () => {
      const s = await svc().from("question_sets").insert({ subject_id: personalId, title: `${tag}-bad` }).select("id").single();
      if (s.error) throw s.error;
      const q = await svc().from("questions").insert({ subject_id: personalId, set_id: s.data.id, prompt: "선지 부족", ord: 1, correct_choice: 1 }).select("id").single();
      if (q.error) throw q.error;
      await svc().from("choices").insert([1].map((ord) => ({ question_id: q.data.id, ord, text: `c${ord}` })));
      return s.data.id as string;
    })();
    const id = req(bad);
    const before = countPub();
    const units = () => sql(`select count(*) from catalog.units where subject_id = '${pubId}'`).rows[0];
    const u0 = units();
    expect(sql(approveSql(id, pubId, "array['롤백장']", "롤백세트"), admin).ok).toBe(false);
    expect(countPub()).toBe(before);
    expect(units()).toBe(u0);
    expect(sql(`select count(*) from catalog.question_sets where title = '롤백세트'`).rows[0]).toBe("0");
    expect(status(id)).toBe("pending");
  });
  it("대기 중 문항을 지우거나 추가하면 content_changed, 요청은 대기 유지, 해시를 지어내도 거부", async () => {
    const set = await addSet(["스냅샷 질문 하나", "스냅샷 질문 둘"]);
    const id = req(set);
    const snap = sql(`select content_hash || ':' || cardinality(question_ids) from authoring.publish_requests where id = '${id}'`).rows[0];
    expect(snap).toMatch(/^[0-9a-f]{32}:2$/);
    const before = countPub();
    const hash = seenHash(id);
    expect(hash).toBe(snap.split(":")[0]);
    // 소유자가 문항 하나를 지운다
    const del = await svc().from("questions").delete().eq("set_id", set).eq("ord", 2);
    expect(del.error).toBeNull();
    expect(sql(approveSql(id, pubId, "array['스냅장']", "스냅본", hash), admin).message).toMatch(/content_changed/);
    expect(sql(approveSql(id, pubId, "array['스냅장']", "스냅본", "0".repeat(32)), admin).message).toMatch(/content_changed/);
    expect(countPub()).toBe(before);
    expect(status(id)).toBe("pending");
    // 문항을 새로 더해도(개수가 같아져도 내용이 다르다) 승인되지 않는다
    const q = await svc().from("questions").insert({ subject_id: personalId, set_id: set, prompt: "몰래 추가", ord: 2, correct_choice: 1 }).select("id").single();
    expect(q.error).toBeNull();
    await svc().from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.data!.id, ord, text: `c${ord}` })));
    expect(sql(approveSql(id, pubId, "array['스냅장']", "스냅본", hash), admin).message).toMatch(/content_changed/);
    expect(status(id)).toBe("pending");
  });
  it("동시 승인 2개 중 1개만 성공한다", async () => {
    const set = await addSet(["동시 질문 하나", "동시 질문 둘"]);
    const id = req(set);
    const q = approveSql(id, pubId, "array['동시장']", "동시본");
    const before = Number(countPub());
    const [a, b] = await Promise.all([sqlAsync(q, admin, "authenticated"), sqlAsync(q, admin, "authenticated")]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].find((r) => !r.ok)?.message).toMatch(/already_reviewed/);
    expect(Number(countPub())).toBe(before + 2);
    expect(sql(`select count(*) from catalog.question_sets where title = '동시본'`).rows[0]).toBe("1");
  });
  it("승인 뒤 개인 세트 본문은 관리자에게 다시 닫힌다", async () => {
    const id = sql(`select id from authoring.publish_requests where owner_id = '${owner}' and status = 'approved' limit 1`).rows[0];
    expect(sql(`select count(*) from authoring.pending_request_preview('${id}')`, admin).rows[0]).toBe("0");
    expect(sql(`select count(*) from catalog.questions where set_id = '${setId}'`, admin).rows[0]).toBe("0");
  });
});
