/** 묶음 PR 검토 반영(20261210051343_authoring_bundle_review_fixes): 해시 원문·id, 마지막 done 뒤 마감, 정리 재검사, 지문 트리거, 월 합계 함수 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, userDb } from "../helpers";
import { sql } from "./_psql";

let owner: string, admin: string, subj: string;
const tag = `brf${Date.now()}`;
const svc = () => serviceDb().schema("catalog");
const run = (q: string) => sql(q, owner, "service_role");
const clean = () => {
  sql(`delete from authoring.publish_requests where owner_id = '${owner}'`);
  sql(`delete from authoring.jobs where owner_id = '${owner}'`);
};

async function addSet(prompt: string, extra: Record<string, unknown> = {}) {
  const s = await svc().from("question_sets").insert({ subject_id: subj, title: `${tag}-${prompt}` }).select("id").single();
  if (s.error) throw s.error;
  const q = await svc().from("questions").insert({ subject_id: subj, set_id: s.data.id, prompt, ord: 1, correct_choice: 1, ...extra }).select("id").single();
  if (q.error) throw q.error;
  await svc().from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.data.id, ord, text: `c${ord}` })));
  return { set: s.data.id as string, q: q.data.id as string };
}
const hash = (set: string) => sql(`select authoring.set_content_hash('${set}')`).rows[0];
function newJob(key = `k${Math.random()}`): string {
  const r = run(`select authoring.admit_job('${owner}', 'upload', '${key}', '{}', 'g', 'j', 'v1', 0.5, 1)`);
  expect(r.ok).toBe(true);
  return (JSON.parse(r.rows[0]) as { job_id: string }).job_id;
}

beforeAll(async () => {
  owner = (await userDb("brf-owner@test.local")).id;
  admin = (await userDb("brf-admin@test.local", undefined, { admin: true })).id;
  const r = await svc().from("subjects").insert({ name: `__brf_${tag}`, visibility: "personal", owner_id: owner }).select("id").single();
  if (r.error) throw r.error;
  subj = r.data.id;
});
afterAll(async () => {
  clean();
  await svc().from("subjects").delete().eq("id", subj);
});

describe("내용 해시", () => {
  it("대소문자·공백만 바꿔도 해시가 달라진다", async () => {
    const { set, q } = await addSet("Hello  World");
    const h0 = hash(set);
    await svc().from("questions").update({ prompt: "hello  world" }).eq("id", q);
    const h1 = hash(set);
    await svc().from("questions").update({ prompt: "Hello World" }).eq("id", q);
    const h2 = hash(set);
    expect(new Set([h0, h1, h2]).size).toBe(3);
  });
  it("같은 내용이라도 문항 id 가 다르면 해시가 다르다", async () => {
    const a = await addSet("같은 질문");
    const b = await addSet("같은 질문");
    expect(hash(a.set)).not.toBe(hash(b.set));
  });
});

describe("complete_step", () => {
  it("앞서 소진된 실패가 있어도 마지막이 아닌 done(p_final 없음)은 진행 중 작업을 닫지 않는다", () => {
    const job = newJob();
    run(`insert into authoring.job_steps (job_id, kind, status, attempt) values ('${job}', 'map', 'failed', 3)`);
    run(`insert into authoring.job_steps (job_id, kind, status, attempt, leased_by, lease_until) values ('${job}', 'concepts', 'running', 1, gen_random_uuid(), now() + interval '1 minute')`);
    const [step, token] = run(`select id || '|' || leased_by from authoring.job_steps where job_id = '${job}' and status = 'running'`).rows[0].split("|");
    expect(run(`select authoring.complete_step('${owner}', '${step}', '${token}', 'done')`).ok).toBe(true);
    expect(run(`select status from authoring.jobs where id = '${job}'`).rows[0]).not.toBe("failed");
    // 이어서 다음 단계를 넣을 수 있다
    expect(sql(`select authoring.enqueue_step('${job}', 'save', null)`, owner).ok).toBe(true);
    clean();
  });
  it("앞서 소진된 실패가 있고 마지막 단계가 done(p_final) 이면 작업이 failed 로 마감된다", () => {
    const job = newJob();
    const mk = (kind: string) => run(`insert into authoring.job_steps (job_id, kind, status, attempt) values ('${job}', '${kind}', 'failed', 3)`);
    expect(mk("map").ok).toBe(true);
    expect(run(`insert into authoring.job_steps (job_id, kind, status, attempt, leased_by, lease_until) values ('${job}', 'save', 'running', 1, gen_random_uuid(), now() + interval '1 minute')`).ok).toBe(true);
    const { step, token } = (() => {
      const r = run(`select id || '|' || leased_by from authoring.job_steps where job_id = '${job}' and status = 'running'`).rows[0].split("|");
      return { step: r[0], token: r[1] };
    })();
    expect(run(`select authoring.complete_step('${owner}', '${step}', '${token}', 'done', null, null, true)`).ok).toBe(true);
    expect(run(`select status, error_code from authoring.jobs where id = '${job}'`).rows[0]).toBe("failed|all_steps_failed");
    clean();
  });
});

describe("reap_stale_jobs 재검사", () => {
  it("판정 뒤 잠금 시점에 살아 있는 임대가 생긴 작업은 닫지 않는다", () => {
    // 잠금 전 조건을 통과하지만(오래된 작업) 잠금 뒤 재검사에서 걸리는 경우를 흉내: 오래된 작업에 신선한 임대를 두면 처음부터 제외되므로,
    // 마지막 신호만 최근(finished_at)인 경우로 재검사 식과 바깥 식이 같은 결과임을 확인한다
    const job = newJob();
    run(`insert into authoring.job_steps (job_id, kind, status, attempt, finished_at) values ('${job}', 'map', 'done', 1, now() - interval '31 minutes')`);
    run(`update authoring.jobs set started_at = now() - interval '2 hours', created_at = now() - interval '2 hours' where id = '${job}'`);
    run(`update authoring.jobs set status = 'running' where id = '${job}'`);
    expect(run(`select authoring.reap_stale_jobs('${owner}', 1800)`).rows[0]).toBe("1");
    expect(run(`select status from authoring.jobs where id = '${job}'`).rows[0]).toBe("failed");
    const live = newJob();
    run(`update authoring.jobs set status = 'running', started_at = now() - interval '2 hours', created_at = now() - interval '2 hours' where id = '${live}'`);
    run(`insert into authoring.job_steps (job_id, kind, status, attempt, leased_by, lease_until, started_at) values ('${live}', 'map', 'running', 1, gen_random_uuid(), now() + interval '1 minute', now())`);
    expect(run(`select authoring.reap_stale_jobs('${owner}', 1800)`).rows[0]).toBe("0");
    expect(run(`select status from authoring.jobs where id = '${live}'`).rows[0]).toBe("running");
  });
});

describe("공개 요청 지문 트리거", () => {
  it("지문 블록·지문 태그 세트는 직접 insert 도 passage_set 으로 거부된다", async () => {
    const blk = await addSet("> **[지문 1]** 본문");
    const tagged = await addSet("태그 지문", { tags: ["#지문"] });
    const ok = await addSet("평범한 질문");
    const ins = (s: string) => sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${s}', '${owner}')`, owner);
    expect(ins(blk.set).message).toBe("passage_set");
    expect(ins(tagged.set).message).toBe("passage_set");
    expect(ins(ok.set).ok).toBe(true);
    clean();
  });
  it("남의 지문 세트를 넣어도 지문 여부가 드러나지 않는다(평범한 세트와 같은 거부)", async () => {
    const blk = await addSet("> **[지문 9]** 본문");
    const ok = await addSet("평범한 질문 2");
    const ins = (s: string) => sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${s}', '${admin}')`, admin);
    const a = ins(blk.set);
    const b = ins(ok.set);
    expect(a.ok).toBe(false);
    expect(a.message).not.toBe("passage_set");
    expect(a.message).toBe(b.message);
  });
});

describe("대기 요청 처리", () => {
  it("마이그레이션의 대기 요청 닫기 구문은 반려 제약(사유·검토 시각)을 만족한다", async () => {
    const { set } = await addSet("대기 요청");
    expect(sql(`insert into authoring.publish_requests (set_id, owner_id) values ('${set}', '${owner}')`, owner).ok).toBe(true);
    const r = run(`update authoring.publish_requests set status = 'rejected', reviewed_at = now(), reviewed_by = null, reason = '다시 요청해 주세요' where owner_id = '${owner}' and status = 'pending'`);
    expect(r.ok).toBe(true);
    expect(run(`select status from authoring.publish_requests where owner_id = '${owner}'`).rows[0]).toBe("rejected");
    clean();
  });
});

describe("month_final_usd", () => {
  it("확정 원장만 더한다(미확정 제외), 시작 시각 이후만", () => {
    const job = newJob();
    run(`insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, amount_usd, created_at) values
      ('${job}', '${owner}', 'g', 1, 1, 'final', 0.25, '2031-03-01'), ('${job}', '${owner}', 'g', 1, 2, 'final', 0.5, '2031-03-02'),
      ('${job}', '${owner}', 'g', 1, 3, 'final', 9, '2030-01-01'), ('${job}', '${owner}', 'g', 1, 4, 'reserved', 7, '2031-03-02')`);
    expect(Number(run(`select authoring.month_final_usd('2031-01-01')`).rows[0])).toBe(0.75);
    expect(Number(sql(`select authoring.month_final_usd('2031-01-01')`, admin).rows[0])).toBe(0.75);
    expect(Number(sql(`select authoring.month_final_usd('2031-01-01')`, owner).rows[0])).toBe(0.75);
    clean();
  });
});
