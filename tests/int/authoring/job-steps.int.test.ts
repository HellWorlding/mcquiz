/**
 * 단계 표·임대(acquire_step 등)와 끊긴 running 작업 정리(reap_stale_jobs). 사용자 생성 32/40.
 * authoring 은 PostgREST 에 아직 노출되지 않아 psql 로 사용자 세션을 흉내 낸다(_psql.ts).
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { tempSubject, userDb } from "../helpers";
import { sql, sqlAsync } from "./_psql";

let u1: string, u2: string;
const ids = () => `'${u1}','${u2}'`;

beforeAll(async () => {
  u1 = (await userDb("authoring-steps-1@test.local")).id;
  u2 = (await userDb("authoring-steps-2@test.local")).id;
});

afterEach(() => {
  sql(`delete from authoring.jobs where owner_id in (${ids()})`);
  sql(`update authoring.settings set stop_switch = false, daily_variant_cap = 20`);
});

const svc = (q: string) => sql(q, u1, "service_role");
function newJob(uid = u1, key = `k${Math.random()}`): string {
  const r = sql(`select authoring.admit_job('${uid}', 'upload', '${key}', '{}', 'g', 'j', 'v1', 0.5, 1)`, uid, "service_role");
  expect(r.ok).toBe(true);
  return (JSON.parse(r.rows[0]) as { job_id: string }).job_id;
}
const enqueue = (job: string, kind = "generate", concept = "null", as = u1) =>
  sql(`select authoring.enqueue_step('${job}', '${kind}', ${concept})`, as);
const acquire = (job: string, as = u1, lease = 90) => sql(`select authoring.acquire_step('${job}', null, ${lease})`, as);
/** 단계 마감은 서버(service_role)만: 소유자 id 를 p_owner 로 넘긴다 */
const complete = (step: string | undefined, token: string | undefined, status: string, owner = u1, error = "null") =>
  sql(`select authoring.complete_step('${owner}', '${step}', '${token}', '${status}', ${error})`, owner, "service_role");
const got = (r: { rows: string[] }) => JSON.parse(r.rows[0]) as { acquired: boolean; reason?: string; step_id?: string; token?: string; attempt?: number };
const expire = (job: string) => svc(`update authoring.job_steps set lease_until = now() - interval '1 second' where job_id = '${job}' and status = 'running'`);

describe("단계 키·멱등", () => {
  it("같은 (작업, 종류, 개념) 단계는 한 줄: 개념 없는 단계도 작업당 하나", () => {
    const job = newJob();
    const a = enqueue(job, "map").rows[0];
    expect(enqueue(job, "map").rows[0]).toBe(a);
    const c = sql(`select authoring.add_concept('${job}', '개념1', '[]', '{}', 1, 3, '{}')`, u1);
    expect(c.ok).toBe(true);
    const g1 = enqueue(job, "generate", `'${c.rows[0]}'`).rows[0];
    expect(enqueue(job, "generate", `'${c.rows[0]}'`).rows[0]).toBe(g1);
    expect(svc(`select count(*) from authoring.job_steps where job_id = '${job}'`).rows[0]).toBe("2");
    // 표 제약: service 가 직접 같은 키를 또 넣어도 거부
    const dup = svc(`insert into authoring.job_steps (job_id, kind) values ('${job}', 'map')`);
    expect(dup.code).toBe("23505");
  });

  it("같은 제목 개념을 다시 넣으면 대체된다(한 벌)", () => {
    const job = newJob();
    const a = sql(`select authoring.add_concept('${job}', 'c', '[]', '{}', 1, 3, '{}')`, u1).rows[0];
    const b = sql(`select authoring.add_concept('${job}', 'c', '[]', '{}', 2, 5, '{}')`, u1).rows[0];
    expect(b).toBe(a);
    expect(svc(`select count(*), max(target_count) from authoring.concepts where job_id = '${job}'`).rows[0]).toBe("1|5");
  });
});

describe("임대", () => {
  it("두 탭이 동시에 불러도 한 탭만 잡는다", async () => {
    const job = newJob();
    enqueue(job, "map");
    enqueue(job, "save");
    const q = `select authoring.acquire_step('${job}', null, 90)`;
    const [x, y] = await Promise.all([sqlAsync(q, u1, "authenticated"), sqlAsync(q, u1, "authenticated")]);
    const rs = [got(x), got(y)];
    expect(rs.filter((r) => r.acquired)).toHaveLength(1);
    expect(rs.find((r) => !r.acquired)?.reason).toBe("busy");
    expect(svc(`select count(*) from authoring.job_steps where job_id = '${job}' and status = 'running'`).rows[0]).toBe("1");
    expect(svc(`select status from authoring.jobs where id = '${job}'`).rows[0]).toBe("running");
  });

  it("만료 전 재획득 불가, 만료 뒤 재획득(attempt+1, 토큰 교체), 옛 토큰은 마감 거부", () => {
    const job = newJob();
    enqueue(job);
    const first = got(acquire(job));
    expect(first).toMatchObject({ acquired: true, attempt: 1 });
    expect(got(acquire(job)).acquired).toBe(false);
    expire(job);
    const second = got(acquire(job));
    expect(second).toMatchObject({ acquired: true, attempt: 2 });
    expect(second.token).not.toBe(first.token);
    const stale = complete(first.step_id, first.token, 'done');
    expect(stale.message).toBe("lease_lost");
    expect(complete(second.step_id, second.token, 'done').ok).toBe(true);
    expect(got(acquire(job))).toMatchObject({ acquired: false, reason: "none" });
  });

  it("같은 단계를 다시 돌려도 초안(job_items)은 슬롯당 1벌 (UG33)", () => {
    const job = newJob();
    enqueue(job);
    got(acquire(job));
    expire(job);
    got(acquire(job)); // 재실행
    for (const v of ["pending", "passed"]) {
      expect(svc(`insert into authoring.job_items (job_id, slot, verdict) values ('${job}', 1, '${v}') on conflict (job_id, slot) do update set verdict = excluded.verdict, attempt = authoring.job_items.attempt + 1`).ok).toBe(true);
    }
    expect(svc(`select count(*), max(verdict) from authoring.job_items where job_id = '${job}'`).rows[0]).toBe("1|passed");
  });

  it("긴급 정지 스위치가 켜지면 거부, 취소된 작업은 잡히지 않는다", () => {
    const job = newJob();
    enqueue(job);
    svc(`update authoring.settings set stop_switch = true`);
    expect(acquire(job).message).toBe("breaker");
    svc(`update authoring.settings set stop_switch = false`);
    svc(`select authoring.finish_job('${u1}', '${job}', 'cancelled')`);
    expect(got(acquire(job))).toMatchObject({ acquired: false, reason: "job_cancelled" });
  });

  it("not_before 가 미래인 단계는 잡히지 않는다", () => {
    const job = newJob();
    sql(`select authoring.enqueue_step('${job}', 'save', null, now() + interval '1 hour')`, u1);
    expect(got(acquire(job)).reason).toBe("none");
  });
});

describe("타인 작업 격리", () => {
  it("타인 작업의 단계·개념은 읽기 0행, 함수는 거부, 직접 쓰기도 거부", () => {
    const job = newJob();
    enqueue(job);
    sql(`select authoring.add_concept('${job}', 'c', '[]', '{}', 1, 1, '{}')`, u1);
    expect(sql(`select count(*) from authoring.job_steps`, u2).rows[0]).toBe("0");
    expect(sql(`select count(*) from authoring.concepts`, u2).rows[0]).toBe("0");
    expect(sql(`select count(*) from authoring.job_steps where job_id = '${job}'`, u1).rows[0]).toBe("1");
    expect(enqueue(job, "x", "null", u2).code).toBe("42501");
    expect(acquire(job, u2).code).toBe("42501");
    expect(sql(`select authoring.add_concept('${job}', 'z', '[]', '{}', 1, 1, '{}')`, u2).code).toBe("42501");
    expect(sql(`insert into authoring.job_steps (job_id, kind) values ('${job}', 'y')`, u1).ok).toBe(false);
    expect(sql(`update authoring.job_steps set status = 'done'`, u1).ok).toBe(false);
    // anon 은 함수도 못 부른다
    expect(sql(`select authoring.acquire_step('${job}')`, u1, "anon").ok).toBe(false);
  });
});

describe("끊긴 작업 정리", () => {
  const age = (job: string, sec: number) => svc(`update authoring.jobs set started_at = now() - interval '${sec} seconds', created_at = now() - interval '${sec} seconds' where id = '${job}'`);
  const admitAgain = () => sql(`select authoring.admit_job('${u1}', 'upload', 'again', '{}', 'g', 'j', 'v1', 0.5, 1)`, u1, "service_role");

  it("임대·시작이 30분 넘게 조용한 running 작업은 reap_my_stale_jobs 뒤 다시 접수할 수 있다. 원장은 insert-only", () => {
    const job = newJob();
    enqueue(job);
    expect(acquire(job, u1, 10).ok).toBe(true);
    expect(svc(`select authoring.record_cost('${u1}', '${job}', 'gen', 1, 1, 'g', 100000, 0, 1, 0)`).ok).toBe(true);
    const ledgerBefore = svc(`select count(*) from authoring.cost_ledger where job_id = '${job}'`).rows[0];
    // 29분 전 신호: 아직 이어 갈 수 있다 -> 정리 0건, admit 은 concurrent
    svc(`update authoring.job_steps set started_at = now() - interval '29 minutes', lease_until = now() - interval '29 minutes' where job_id = '${job}'`);
    age(job, 3600);
    expect(sql(`select authoring.reap_my_stale_jobs()`, u1).rows[0]).toBe("0");
    expect(admitAgain().message).toBe("concurrent");
    // 만료된 임대를 이어서 다시 잡을 수 있다
    expect(got(acquire(job))).toMatchObject({ acquired: true, attempt: 2 });
    svc(`update authoring.job_steps set started_at = now() - interval '31 minutes', lease_until = now() - interval '31 minutes' where job_id = '${job}'`);
    expect(sql(`select authoring.reap_my_stale_jobs()`, u1).rows[0]).toBe("1");
    expect(admitAgain().ok).toBe(true);
    expect(svc(`select status, error_code, reserved_usd, final_usd from authoring.jobs where id = '${job}'`).rows[0]).toBe("failed|abandoned|0.000000|0.100000");
    expect(svc(`select status, error from authoring.job_steps where job_id = '${job}'`).rows[0]).toBe("failed|abandoned");
    expect(svc(`select count(*) from authoring.cost_ledger where job_id = '${job}'`).rows[0]).toBe(ledgerBefore);
    expect(svc(`select count(*) from authoring.cost_ledger where job_id = '${job}' and state = 'reserved'`).rows[0]).toBe("1");
  });

  it("시작 안 한 queued 작업도 30분 뒤 cancelled 로 정리되고 예약이 풀린다", () => {
    const job = newJob();
    expect(sql(`select authoring.reap_my_stale_jobs()`, u1).rows[0]).toBe("0");
    age(job, 31 * 60);
    expect(sql(`select authoring.reap_my_stale_jobs()`, u1).rows[0]).toBe("1");
    expect(svc(`select status, error_code, reserved_usd from authoring.jobs where id = '${job}'`).rows[0]).toBe("cancelled|abandoned|0.000000");
    expect(admitAgain().ok).toBe(true);
  });

  it("살아 있는 임대가 있으면 정리되지 않는다. 정리(전체)는 service_role 만, 내 정리는 내 작업만", () => {
    const job = newJob();
    enqueue(job);
    got(acquire(job));
    age(job, 3600);
    expect(svc(`select authoring.reap_stale_jobs('${u1}')`).rows[0]).toBe("0");
    expect(sql(`select authoring.reap_stale_jobs()`, u1).ok).toBe(false);
    const j2 = newJob(u2);
    age(j2, 3600);
    expect(sql(`select authoring.reap_my_stale_jobs()`, u1).rows[0]).toBe("0");
    expect(svc(`select status from authoring.jobs where id = '${j2}'`).rows[0]).toBe("queued");
  });

  it("admit_job 은 정리하지 않는다(뒤 예외로 되돌려지지 않게 use case 가 따로 부른다)", () => {
    const job = newJob();
    age(job, 3600);
    expect(admitAgain().message).toBe("concurrent");
    expect(svc(`select status from authoring.jobs where id = '${job}'`).rows[0]).toBe("queued");
  });
});

describe("재시도 상한·입력 제한", () => {
  it("시도 3회를 쓰면 만료 단계는 failed(max_attempts), 재큐는 상한 안에서만", () => {
    const job = newJob();
    const sid = enqueue(job).rows[0];
    enqueue(job, "save"); // 아직 기다리는 단계가 있어 작업은 살아 있다(전부 실패 규칙은 아래 후속 테스트)
    svc(`update authoring.job_steps set not_before = now() + interval '1 hour' where job_id = '${job}' and kind = 'save'`);
    for (let i = 1; i <= 3; i++) {
      expect(got(acquire(job))).toMatchObject({ acquired: true, attempt: i });
      expire(job);
    }
    expect(got(acquire(job)).reason).toBe("none");
    expect(svc(`select status, error, attempt from authoring.job_steps where id = '${sid}'`).rows[0]).toBe("failed|max_attempts|3");
    expect(sql(`select authoring.requeue_step('${sid}')`, u1).message).toBe("max_attempts");
  });

  it("실패 단계는 상한 안에서 다시 줄 선다. 타인·비실패 단계는 거부", () => {
    const job = newJob();
    const sid = enqueue(job).rows[0];
    expect(sql(`select authoring.requeue_step('${sid}')`, u1).code).toBe("P0001"); // queued 는 재큐 대상 아님
    const g = got(acquire(job));
    complete(sid, g.token, 'failed', u1, "'boom'");
    expect(sql(`select authoring.requeue_step('${sid}')`, u2).code).toBe("42501");
    expect(sql(`select authoring.requeue_step('${sid}')`, u1).ok).toBe(true);
    expect(got(acquire(job))).toMatchObject({ acquired: true, attempt: 2 });
  });

  it("kind 허용 목록·크기 상한·skipped 마감 거부", () => {
    const job = newJob();
    expect(enqueue(job, "evil").code).toBe("P0001");
    expect(sql(`select authoring.add_concept('${job}', 'c', '[]', array(select gen_random_uuid() from generate_series(1, 201)), 1, 1, '{}')`, u1).code).toBe("P0001");
    expect(sql(`select authoring.add_concept('${job}', 'c', '{}', '{}', 1, 1, '{}')`, u1).code).toBe("P0001");
    enqueue(job);
    const g = got(acquire(job));
    expect(complete(g.step_id, g.token, 'skipped').code).toBe("P0001");
    expect(complete(g.step_id, crypto.randomUUID(), 'done').message).toBe("lease_lost");
  });
});

describe("후속(32b): 완료 위조 방지·소속 재확인·전 단계 실패·상한", () => {
  it("사용자 세션은 complete_step 을 못 부른다(done 위조 불가). 서버(service_role)만, 남의 작업은 거부", () => {
    const job = newJob();
    const sid = enqueue(job).rows[0];
    const g = got(acquire(job));
    const forged = sql(`select authoring.complete_step('${u1}', '${sid}', '${g.token}', 'done')`, u1, "authenticated");
    expect(forged.ok).toBe(false);
    expect(forged.code).toBe("42501");
    expect(svc(`select status from authoring.job_steps where id = '${sid}'`).rows[0]).toBe("running");
    expect(complete(sid, g.token, "done", u2).code).toBe("42501");
    expect(complete(sid, g.token, "done").ok).toBe(true);
  });

  it("남의 과목 chunk·단원은 거부, 이 작업 과목 것은 통과, 과목 없는 작업은 거부", async () => {
    const mine = await tempSubject();
    const other = await tempSubject();
    try {
      const mk = (sub: string) => {
        const src = svc(`insert into knowledge.sources (subject_id, title, content) values ('${sub}', 't', 'c') returning id`).rows[0];
        return svc(`insert into knowledge.chunks (source_id, subject_id, ord, content) values ('${src}', '${sub}', 0, 'c') returning id`).rows[0];
      };
      const cMine = mk(mine.id);
      const cOther = mk(other.id);
      const uOther = svc(`insert into catalog.units (subject_id, no, title, sort) values ('${other.id}', '1', 'u', 1) returning id`).rows[0];
      const job = newJob();
      const add = (chunks: string, unit = "null") => sql(`select authoring.add_concept('${job}', 'c${Math.random()}', '[]', ${chunks}, 1, 1, '{}', ${unit})`, u1);
      expect(add(`array['${cMine}']::uuid[]`).code).toBe("P0001"); // 작업에 과목이 아직 없다
      svc(`update authoring.jobs set subject_id = '${mine.id}' where id = '${job}'`);
      expect(add(`array['${cOther}']::uuid[]`).code).toBe("P0001");
      expect(add(`array['${cMine}','${cOther}']::uuid[]`).code).toBe("P0001");
      expect(add(`array[gen_random_uuid()]`).code).toBe("P0001");
      expect(add(`'{}'`, `'${uOther}'`).code).toBe("P0001");
      expect(add(`array['${cMine}','${cMine}']::uuid[]`).ok).toBe(true);
    } finally {
      await mine.cleanup();
      await other.cleanup();
    }
  });

  it("모든 단계가 실패로 끝나면 작업이 failed(all_steps_failed), 재시도 여지가 있거나 done 이 있으면 아니다", () => {
    const job = newJob();
    const a = enqueue(job, "map").rows[0];
    const b = enqueue(job, "save").rows[0];
    let g = got(acquire(job));
    complete(g.step_id, g.token, "done");
    g = got(acquire(job));
    complete(g.step_id, g.token, "failed", u1, "'x'");
    expect(svc(`select status from authoring.jobs where id = '${job}'`).rows[0]).toBe("running"); // done 이 하나 있다
    // 단일 단계: 시도 3회를 모두 실패하면 작업 failed
    const job2 = newJob(u2);
    const only = enqueue(job2, "map", "null", u2).rows[0];
    for (let i = 1; i <= 3; i++) {
      const x = got(acquire(job2, u2));
      expect(x).toMatchObject({ acquired: true, attempt: i });
      complete(x.step_id, x.token, "failed", u2);
      expect(svc(`select status from authoring.jobs where id = '${job2}'`).rows[0]).toBe(i < 3 ? "running" : "failed");
      if (i < 3) expect(sql(`select authoring.requeue_step('${only}')`, u2).ok).toBe(true);
    }
    expect(svc(`select status, error_code, reserved_usd from authoring.jobs where id = '${job2}'`).rows[0]).toBe("failed|all_steps_failed|0.000000");
    void a;
    void b;
  });

  it("앞 단계 done·뒤 단계 3회 소진이면 작업 failed(초안은 남고) 곧바로 재접수된다", () => {
    const job = newJob();
    enqueue(job, "map");
    enqueue(job, "save");
    const a = got(acquire(job));
    complete(a.step_id, a.token, "done");
    sql(`insert into authoring.job_items (job_id, slot) values ('${job}', 1)`, u1, "service_role");
    for (let i = 1; i <= 3; i++) {
      const x = got(acquire(job));
      expect(x).toMatchObject({ acquired: true, attempt: i });
      complete(x.step_id, x.token, "failed");
      if (i < 3) sql(`select authoring.requeue_step('${x.step_id}')`, u1);
    }
    expect(svc(`select status, error_code from authoring.jobs where id = '${job}'`).rows[0]).toBe("failed|all_steps_failed");
    expect(svc(`select count(*) from authoring.job_items where job_id = '${job}'`).rows[0]).toBe("1");
    expect(sql(`select authoring.admit_job('${u1}', 'upload', 'again', '{}', 'g', 'j', 'v1', 0.5, 1)`, u1, "service_role").ok).toBe(true);
  });

  it("만료로 max_attempts 가 된 단계만 남아도 acquire 가 작업을 failed 로 마감한다", () => {
    const job = newJob();
    enqueue(job);
    for (let i = 1; i <= 3; i++) {
      expect(got(acquire(job)).acquired).toBe(true);
      expire(job);
    }
    expect(got(acquire(job)).reason).toBe("job_failed");
    expect(svc(`select status, error_code from authoring.jobs where id = '${job}'`).rows[0]).toBe("failed|all_steps_failed");
  });

  it("끊긴 작업이 있어도 30분 뒤 admit 경로(reap_stale_jobs, service_role)로 정리돼 다시 접수된다", () => {
    const job = newJob();
    enqueue(job);
    acquire(job, u1, 10);
    svc(`update authoring.job_steps set started_at = now() - interval '31 minutes', lease_until = now() - interval '31 minutes' where job_id = '${job}'`);
    svc(`update authoring.jobs set started_at = now() - interval '2 hours', created_at = now() - interval '2 hours' where id = '${job}'`);
    expect(sql(`select authoring.admit_job('${u1}', 'upload', 'again', '{}', 'g', 'j', 'v1', 0.5, 1)`, u1, "service_role").message).toBe("concurrent");
    expect(sql(`select authoring.reap_stale_jobs('${u1}', 1800)`, u1, "service_role").rows[0]).toBe("1");
    expect(sql(`select authoring.admit_job('${u1}', 'upload', 'again', '{}', 'g', 'j', 'v1', 0.5, 1)`, u1, "service_role").ok).toBe(true);
  });

  it("target_count·weight 상한", () => {
    const job = newJob();
    expect(sql(`select authoring.add_concept('${job}', 'a', '[]', '{}', 1, 1001, '{}')`, u1).code).toBe("P0001");
    expect(sql(`select authoring.add_concept('${job}', 'b', '[]', '{}', 1001, 1, '{}')`, u1).code).toBe("P0001");
    expect(sql(`select authoring.add_concept('${job}', 'c', '[]', '{}', 1000, 1000, '{}')`, u1).ok).toBe(true);
    expect(svc(`update authoring.concepts set target_count = 1001 where job_id = '${job}'`).code).toBe("23514");
  });
});
