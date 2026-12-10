/**
 * authoring.publish_requests RLS·UG3(대기 세트 본문 읽기). 사용자 생성 20/40.
 * authoring 은 아직 PostgREST 에 노출되지 않아(조각 7) psql 로 사용자 세션을 흉내 낸다(_psql.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, userDb } from "../helpers";
import { sql } from "./_psql";

let owner: string, other: string, admin: string;
let subjectId: string, setId: string, qId: string;
const tag = `pr${Date.now()}`;
const cleanupReq = () => sql(`delete from authoring.publish_requests where owner_id in ('${owner}','${other}')`);
const asAdmin = (q: string) => sql(q, admin);
const adminSees = () => [
  asAdmin(`select count(*) from catalog.question_sets where id = '${setId}'`).rows[0],
  asAdmin(`select count(*) from catalog.questions where set_id = '${setId}'`).rows[0],
  asAdmin(`select count(*) from catalog.choices where question_id = '${qId}'`).rows[0],
];
const preview = (id: string, as = admin) => sql(`select count(*) from authoring.pending_request_preview('${id}')`, as).rows[0];
const req = (as: string, who = as, set = setId) =>
  sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${set}', '${who}') returning id`, as);

beforeAll(async () => {
  owner = (await userDb("pubreq-owner@test.local")).id;
  other = (await userDb("pubreq-other@test.local")).id;
  admin = (await userDb("pubreq-admin@test.local", undefined, { admin: true })).id;
  const svc = serviceDb().schema("catalog");
  const s = await svc.from("subjects").insert({ name: `__pubreq_${tag}`, visibility: "personal", owner_id: owner }).select("id").single();
  if (s.error) throw s.error;
  subjectId = s.data.id;
  const qs = await svc.from("question_sets").insert({ subject_id: subjectId, title: tag }).select("id").single();
  if (qs.error) throw qs.error;
  setId = qs.data.id;
  const q = await svc.from("questions").insert({ subject_id: subjectId, set_id: setId, prompt: "p" }).select("id").single();
  if (q.error) throw q.error;
  qId = q.data.id;
  const c = await svc.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: qId, ord, text: `c${ord}` })));
  if (c.error) throw c.error;
});

afterAll(async () => {
  cleanupReq();
  await serviceDb().schema("catalog").from("subjects").delete().eq("id", subjectId);
});

describe("공개 요청 생성", () => {
  it("소유자는 자기 세트를 대기로 요청한다. 같은 세트의 두 번째 대기 요청은 거부", () => {
    expect(req(owner).ok).toBe(true);
    const again = req(owner);
    expect(again.ok).toBe(false);
    expect(again.code).toBe("23505");
    cleanupReq();
  });
  it("소유자 아닌 사람은 남의 세트·남의 이름으로 요청을 만들 수 없다", () => {
    expect(req(other).code).toBe("42501"); // 남의 세트
    expect(req(other, owner).code).toBe("42501"); // owner_id 위조
    expect(req(admin).code).toBe("42501"); // 관리자도 소유자가 아니면 불가
    expect(sql(`select count(*) from authoring.publish_requests where set_id = '${setId}'`).rows[0]).toBe("0");
  });
  it("상태·검토 열을 직접 채워 삽입할 수 없다(열 권한)", () => {
    expect(sql(`insert into authoring.publish_requests (set_id, owner_id, status) values ('${setId}', '${owner}', 'approved')`, owner).code).toBe("42501");
  });
});

describe("읽기", () => {
  it("본인과 관리자만 읽는다. 타인은 0행", () => {
    expect(req(owner).ok).toBe(true);
    const count = (as: string) => sql(`select count(*) from authoring.publish_requests where set_id = '${setId}'`, as).rows[0];
    expect(count(owner)).toBe("1");
    expect(count(admin)).toBe("1");
    expect(count(other)).toBe("0");
    expect(sql(`select count(*) from authoring.publish_requests`, "00000000-0000-0000-0000-000000000000", "anon").code).toBe("42501");
    cleanupReq();
  });
});

describe("UG3 대기 세트 미리보기(함수)", () => {
  it("관리자 일반 select 는 대기 중에도 본문 0행, 미리보기 함수만 대기 중 열린다. 승인·반려 뒤 0행", () => {
    expect(adminSees()).toEqual(["0", "0", "0"]);
    const id = req(owner).rows[0];
    expect(adminSees()).toEqual(["0", "0", "0"]);
    expect(preview(id)).toBe("1");
    expect(sql(`select jsonb_array_length(choices) from authoring.pending_request_preview('${id}')`, admin).rows[0]).toBe("4");
    expect(asAdmin(`select count(*) from catalog.subjects where id = '${subjectId}'`).rows[0]).toBe("0");
    expect(asAdmin(`update authoring.publish_requests set status = 'approved', reviewed_at = now(), reviewed_by = '${admin}' where id = '${id}'`).ok).toBe(true);
    expect(preview(id)).toBe("0");
    cleanupReq();
    const id2 = req(owner).rows[0];
    expect(preview(id2)).toBe("1");
    expect(asAdmin(`update authoring.publish_requests set status = 'rejected', reviewed_at = now(), reviewed_by = '${admin}', reason = '중복' where id = '${id2}'`).ok).toBe(true);
    expect(preview(id2)).toBe("0");
    cleanupReq();
  });
  it("비관리자(소유자 포함)는 대기 요청에도 미리보기 0행", () => {
    const id = req(owner).rows[0];
    expect(preview(id, owner)).toBe("0");
    expect(preview(id, other)).toBe("0");
    expect(sql(`select count(*) from catalog.question_sets where id = '${setId}'`, other).rows[0]).toBe("0");
    cleanupReq();
  });
});

describe("철회·상한", () => {
  it("소유자만 대기 요청을 철회하고, 철회 뒤 관리자 미리보기는 0행", () => {
    const id = req(owner).rows[0];
    expect(sql(`select authoring.withdraw_publish_request('${id}')`, other).rows[0]).toBe("f");
    expect(sql(`select authoring.withdraw_publish_request('${id}')`, admin).rows[0]).toBe("f");
    expect(preview(id)).toBe("1");
    expect(sql(`select authoring.withdraw_publish_request('${id}')`, owner).rows[0]).toBe("t");
    expect(sql(`select status from authoring.publish_requests where id = '${id}'`, owner).rows[0]).toBe("withdrawn");
    expect(preview(id)).toBe("0");
    expect(sql(`select authoring.withdraw_publish_request('${id}')`, owner).rows[0]).toBe("f"); // 다시 못 바꿈
    // 소유자가 직접 update 로 다른 열을 고칠 수는 없다
    expect(req(owner).ok).toBe(true); // 철회 뒤 새 요청 가능
    expect(sql(`update authoring.publish_requests set reason = 'x' where owner_id = '${owner}' returning id`, owner).rows).toEqual([]);
    cleanupReq();
  });
  it("소유자당 동시 대기 5건 초과 거부, 철회하면 다시 가능", async () => {
    const svc = serviceDb().schema("catalog");
    const sets: string[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await svc.from("question_sets").insert({ subject_id: subjectId, title: `${tag}-${i}` }).select("id").single();
      if (r.error) throw r.error;
      sets.push(r.data.id);
    }
    const ids = sets.slice(0, 5).map((sid) => req(owner, owner, sid).rows[0]);
    const over = req(owner, owner, sets[5]);
    expect(over.ok).toBe(false);
    expect(over.message).toBe("pending_limit");
    expect(sql(`select authoring.withdraw_publish_request('${ids[0]}')`, owner).rows[0]).toBe("t");
    expect(req(owner, owner, sets[5]).ok).toBe(true);
    cleanupReq();
  });
});

describe("검토", () => {
  it("비관리자는 검토할 수 없다(소유자 본인도)", () => {
    const id = req(owner).rows[0];
    const upd = (as: string) => sql(`update authoring.publish_requests set status = 'approved', reviewed_at = now(), reviewed_by = '${as}' where id = '${id}' returning id`, as);
    expect(upd(owner).rows).toEqual([]);
    expect(upd(other).rows).toEqual([]);
    expect(sql(`select status from authoring.publish_requests where id = '${id}'`).rows[0]).toBe("pending");
    cleanupReq();
  });
  it("관리자는 검토자를 본인으로만, 반려엔 사유 필요, 검토 뒤 다시 못 고친다, 요청 열은 못 고친다", () => {
    const id = req(owner).rows[0];
    expect(asAdmin(`update authoring.publish_requests set status = 'approved', reviewed_at = now(), reviewed_by = '${owner}' where id = '${id}' returning id`).rows).toEqual([]);
    expect(asAdmin(`update authoring.publish_requests set status = 'rejected', reviewed_at = now(), reviewed_by = '${admin}' where id = '${id}'`).code).toBe("23514");
    expect(asAdmin(`update authoring.publish_requests set owner_id = '${other}' where id = '${id}'`).code).toBe("42501");
    expect(asAdmin(`update authoring.publish_requests set status = 'rejected', reviewed_at = now(), reviewed_by = '${admin}', reason = 'x' where id = '${id}' returning id`).rows).toEqual([id]);
    expect(asAdmin(`update authoring.publish_requests set status = 'approved', reviewed_at = now(), reviewed_by = '${admin}' where id = '${id}' returning id`).rows).toEqual([]);
    expect(asAdmin(`delete from authoring.publish_requests where id = '${id}'`).code).toBe("42501");
    cleanupReq();
  });
});
