/**
 * 복수 정답 5/12 (20261224222355_multi_answer_publish_lesson): 공개 요청 해시 불변(MA10)·미리보기 선지 정답 표시·복수 정답 개인 문항 승인 복사.
 * 복수 정답 개인 문항은 행을 직접 넣어 준비한다(옛 열 correct_choice = null, 선지 is_correct 여러 개 — MA9 상태).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { publishSetReader } from "@/contexts/authoring/infrastructure/supabase/publish.repo";
import { serviceDb, userDb } from "../helpers";
import { sql } from "./_psql";

let owner: string, admin: string, personalId: string, pubId: string;
let ownerDb: Awaited<ReturnType<typeof userDb>>["db"], adminDb: Awaited<ReturnType<typeof userDb>>["db"];
const asUser = (id: string, isAdmin: boolean): CurrentUser => ({ id, email: `${id}@x`, displayName: null, isAdmin, aiLimit: null });
const tag = `map${Date.now()}`;
const svc = () => serviceDb().schema("catalog");

// 이관 전 해시 정의(20261210051343) 그대로: 정답 부분은 옛 열 correct_choice
const oldHash = (set: string) => sql(String.raw`select md5(coalesce(string_agg(
    q.id::text || E'\x01' || q.prompt || E'\x01' || coalesce(q.correct_choice::text, '') || E'\x01' || coalesce(q.explanation, '') || E'\x01' || coalesce(q.hint, '')
      || E'\x01' || coalesce(q.difficulty, '') || E'\x01' || coalesce(array_to_string(q.tags, ','), '') || E'\x01'
      || coalesce((select string_agg(c.ord::text || ':' || c.text || ':' || coalesce(c.explanation, ''), E'\x02' order by c.ord)
                   from catalog.choices c where c.question_id = q.id), ''),
    E'\x03' order by q.ord, q.id), '')) from catalog.questions q where q.set_id = '${set}'`).rows[0];
const hash = (set: string) => sql(`select authoring.set_content_hash('${set}')`).rows[0];
const answers = (where: string) =>
  sql(`select string_agg(coalesce(q.correct_choice::text, '-') || ':' || coalesce((select string_agg(c.ord::text, ',' order by c.ord) from catalog.choices c where c.question_id = q.id and c.is_correct), '') || ':' || q.needs_review || ':' || q.choice_count, ' ' order by q.ord) from catalog.questions q where ${where}`).rows[0];

/** 문항: single 이면 옛 방식(correct_choice 만, 선지 정답 표시는 동기화 트리거가 채움), 아니면 선지 is_correct 를 직접 */
async function addSet(items: { prompt: string; correct: number[]; n?: number; single?: boolean; review?: boolean }[]) {
  const s = await svc().from("question_sets").insert({ subject_id: personalId, title: `${tag}-${items[0].prompt}` }).select("id").single();
  if (s.error) throw s.error;
  for (const [i, it] of items.entries()) {
    const n = it.n ?? 4;
    const q = await svc().from("questions").insert({
      subject_id: personalId, set_id: s.data.id, prompt: it.prompt, ord: i + 1, choice_count: n, hint: "힌트",
      correct_choice: it.correct.length === 1 ? it.correct[0] : null, needs_review: it.review ?? it.correct.length === 0,
    }).select("id").single();
    if (q.error) throw q.error;
    const rows = Array.from({ length: n }, (_, k) => ({ question_id: q.data.id, ord: k + 1, text: `${it.prompt} c${k + 1}`, explanation: `e${k + 1}`, ...(it.single ? {} : { is_correct: it.correct.includes(k + 1) }) }));
    const c = await svc().from("choices").insert(rows);
    if (c.error) throw c.error;
  }
  return s.data.id as string;
}
const request = (set: string) => {
  sql(`delete from authoring.publish_requests where owner_id = '${owner}' and status = 'pending'`);
  return sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${set}', '${owner}') returning id`, owner).rows[0];
};
const approve = (id: string, title: string) =>
  sql(`select authoring.approve_publish_request('${id}', '${pubId}', array['1장'], '${title}', (select content_hash from authoring.publish_requests where id = '${id}'))`, admin);

beforeAll(async () => {
  ({ id: owner, db: ownerDb } = await userDb("map-owner@test.local"));
  ({ id: admin, db: adminDb } = await userDb("map-admin@test.local", undefined, { admin: true }));
  const mk = async (name: string, visibility: string, extra: Record<string, unknown> = {}) => {
    const r = await svc().from("subjects").insert({ name: `__${name}_${tag}`, visibility, ...extra }).select("id").single();
    if (r.error) throw r.error;
    return r.data.id as string;
  };
  personalId = await mk("map_personal", "personal", { owner_id: owner });
  pubId = await mk("map_pub", "public");
});
afterAll(async () => {
  sql(`delete from authoring.publish_requests where owner_id = '${owner}'`);
  for (const id of [personalId, pubId]) await svc().from("subjects").delete().eq("id", id);
});

describe("내용 해시 (MA10)", () => {
  it("단일 정답·정답 없음 문항만 있는 세트의 해시는 이관 전 정의와 바이트 단위로 같다", async () => {
    const set = await addSet([{ prompt: "단일 정답", correct: [2], single: true }, { prompt: "정답 없음", correct: [] }]);
    expect(hash(set)).toMatch(/^[0-9a-f]{32}$/);
    expect(hash(set)).toBe(oldHash(set));
  });
  it("복수 정답 집합이 바뀌면 해시가 바뀌고, 대기 요청의 승인은 content_changed 로 막힌다", async () => {
    const set = await addSet([{ prompt: "복수 정답 바뀜", correct: [1, 3] }]);
    const id = request(set);
    const before = hash(set);
    const q = sql(`select id from catalog.questions where set_id = '${set}'`).rows[0];
    sql(`update catalog.choices set is_correct = (ord in (1, 4)) where question_id = '${q}'`);
    expect(answers(`q.id = '${q}'`)).toBe("-:1,4:false:4"); // 정답 2개 → 옛 열 null 그대로(동기화 트리거 무동작)
    expect(hash(set)).not.toBe(before);
    expect(approve(id, "바뀐 공개본").message).toMatch(/content_changed/);
  });
});

describe("미리보기·승인 복사", () => {
  it("미리보기 선지에 is_correct 가 실리고 correct_choice 는 정답 1개일 때만 번호(MA9)", async () => {
    const set = await addSet([{ prompt: "미리 복수", correct: [2, 3] }, { prompt: "미리 단일", correct: [4], single: true }]);
    const id = request(set);
    const rows = sql(`select coalesce(correct_choice::text, '-') || ':' || (select string_agg((c->>'is_correct'), ',' order by (c->>'ord')::int) from jsonb_array_elements(choices) c) from authoring.pending_request_preview('${id}') order by ord`, admin).rows;
    expect(rows).toEqual(["-:false,true,true,false", "4:false,false,false,true"]);
  });
  it("복수 정답(6지 포함) 개인 문항을 승인하면 공개본의 선지 정답 집합·옛 열(null)·needs_review·선지 수가 원본과 같다", async () => {
    const set = await addSet([{ prompt: "승인 복수 육지", correct: [1, 3, 5], n: 6 }, { prompt: "승인 단일", correct: [2], single: true }, { prompt: "승인 복수 사지", correct: [2, 4] }]);
    const original = answers(`q.set_id = '${set}'`);
    expect(original).toBe("-:1,3,5:false:6 2:2:false:4 -:2,4:false:4");
    const r = approve(request(set), "복수 공개본");
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.rows[0])).toMatchObject({ inserted: 3, held: 0 });
    const pubSet = sql(`select id from catalog.question_sets where subject_id = '${pubId}' and title = '복수 공개본'`).rows[0];
    expect(answers(`q.set_id = '${pubSet}'`)).toBe(original);
    // 해설은 선지 객체와 함께 옮겨진다
    expect(sql(`select string_agg(c.explanation || '=' || c.is_correct, ',' order by c.ord) from catalog.choices c join catalog.questions q on q.id = c.question_id where q.set_id = '${pubSet}' and q.ord = 1`).rows[0])
      .toBe("e1=true,e2=false,e3=true,e4=false,e5=true,e6=false");
  });
  it("미리보기·요청 화면용 데이터(publishSetReader)의 정답은 선지 정답 표시로 계산한 위치 목록 (복수 정답 9/12)", async () => {
    const set = await addSet([{ prompt: "화면 복수", correct: [1, 4] }, { prompt: "화면 단일", correct: [3], single: true }, { prompt: "화면 없음", correct: [] }]);
    const own = await publishSetReader(ownerDb, asUser(owner, false)).ownSet(set);
    expect(own.ok && own.data?.questions.map((q) => [q.prompt, q.correct])).toEqual([["화면 복수", [1, 4]], ["화면 단일", [3]], ["화면 없음", []]]);
    const id = request(set);
    const preview = await publishSetReader(adminDb, asUser(admin, true)).pendingPreview(id);
    expect(preview.ok && preview.data.questions.map((q) => [q.prompt, q.correct, q.choices.length])).toEqual([["화면 복수", [1, 4], 4], ["화면 단일", [3], 4], ["화면 없음", [], 4]]);
  });
});
