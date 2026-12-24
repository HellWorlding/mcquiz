import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

/**
 * 복수 정답 3/12 통계 SQL 전환 (PRD-multi-answer §4.2·§7-9).
 * question_stats·unit_attempt_counts·unit_round_scores·unsolved_questions·finish_check_round 의 "채점된 풀이" 판정이
 * selected_ord 대신 learning.attempt_choices 를 본다.
 * MA5·MA14: 단일 선택 기록에서는 옛 정의와 결과가 같다 · 복수 선택 풀이도 채점된 풀이로 센다 · 판정은 세미조인(행별 함수 호출 없음).
 */
const MIGRATION = "20261224213222_multi_answer_stats_semijoin";
const FNS = ["question_stats", "unit_attempt_counts", "unit_round_scores", "unsolved_questions"] as const;
type Db = Awaited<ReturnType<typeof userDb>>["db"];

describe("복수 정답: 통계·회독 함수가 고른 선지 표로 채점 판정", () => {
  const admin = serviceDb();
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let me: Db;
  let meId: string;
  let otherId: string;

  beforeAll(async () => {
    subject = await tempSubject("public");
    ({ db: me, id: meId } = await userDb(`ma-stats-${tag}@example.com`));
    otherId = (await userDb(`ma-stats-other-${tag}@example.com`)).id;
  });
  afterAll(async () => subject?.cleanup());

  it("MA5·MA14: 단일 선택 기록에서 다섯 함수 결과가 옛 정의와 같다 (롤백 → 재적용 왕복, 한 트랜잭션, 끝에 되돌림)", () => {
    const strip = (s: string) => s.replace(/^\s*(begin|commit);\s*$/gim, "");
    const down = strip(readFileSync(`supabase/rollback/${MIGRATION}_down.sql`, "utf8"));
    const up = readFileSync(`supabase/migrations/${MIGRATION}.sql`, "utf8");
    const [s, set, u1, u2, u3, l1, l2] = Array.from({ length: 7 }, () => randomUUID());
    const [q1, q2, q3, q4, q5, k1, k2, k3] = Array.from({ length: 8 }, () => randomUUID());
    const at = (min: number) => `now() - interval '${100 - min} minutes'`;
    // 단일 선택만: 맞음·틀림·헷갈림만(둘 다 null)·모의고사 안 푼 문항(selected_ord null, is_correct false)·다른 사용자 기록
    const seed = `
      reset role;
      insert into catalog.subjects (id, name, visibility) values ('${s}', '__test_ma_stats_${tag}', 'public');
      insert into catalog.question_sets (id, subject_id, title) values ('${set}', '${s}', 't');
      insert into catalog.units (id, subject_id, title) values ('${u1}', '${s}', 'u1'), ('${u2}', '${s}', 'u2'), ('${u3}', '${s}', 'u3');
      insert into curriculum.lessons (id, subject_id, unit_id, title, status) values ('${l1}', '${s}', '${u2}', 'l1', 'published'), ('${l2}', '${s}', '${u3}', 'l2', 'published');
      insert into catalog.questions (id, subject_id, set_id, unit_id, ord, prompt, correct_choice) values
        ('${q1}', '${s}', '${set}', '${u1}', 1, 'a', 2), ('${q2}', '${s}', '${set}', '${u1}', 2, 'b', 1), ('${q3}', '${s}', '${set}', '${u1}', 3, 'c', 1),
        ('${q4}', '${s}', '${set}', null, 4, 'd', 1), ('${q5}', '${s}', '${set}', null, 5, 'e', 1);
      insert into catalog.questions (id, subject_id, kind, lesson_id, ord, prompt, correct_choice) values
        ('${k1}', '${s}', 'check', '${l1}', 1, 'k1', 1), ('${k2}', '${s}', 'check', '${l1}', 2, 'k2', 1), ('${k3}', '${s}', 'check', '${l2}', 1, 'k3', 1);
      insert into catalog.choices (question_id, ord, text)
        select q, o, 't' from unnest(array['${q1}', '${q2}', '${q3}', '${q4}', '${q5}', '${k1}', '${k2}', '${k3}']::uuid[]) q, generate_series(1, 4) o;
      insert into learning.attempts (user_id, question_id, selected_ord, is_correct, confused, created_at) values
        ('${meId}', '${q1}', 2, true, false, ${at(1)}), ('${meId}', '${q1}', 3, false, false, ${at(2)}),
        ('${meId}', '${q2}', null, null, true, ${at(3)}), ('${meId}', '${q2}', 1, true, false, ${at(4)}),
        ('${meId}', '${q3}', null, false, false, ${at(5)}),
        ('${meId}', '${q4}', null, null, true, ${at(6)}),
        ('${otherId}', '${q5}', 1, true, false, ${at(7)}),
        ('${meId}', '${k1}', 1, true, false, ${at(8)}), ('${meId}', '${k2}', 2, false, false, ${at(9)}), ('${meId}', '${k2}', null, null, true, ${at(10)}),
        ('${meId}', '${k3}', 1, true, false, ${at(11)});
      insert into learning.marks (user_id, question_id, kind) values ('${meId}', '${q4}', 'saved');
      -- 동기화 트리거(deferred)를 지금 돌려 attempt_choices 를 채운다
      set constraints all immediate;`;
    const call = (fn: string) => `learning.${fn}('${s}', '${meId}')`;
    const snapshot = `
      set role service_role;
      select json_build_object(
        'qs', (select json_agg(t order by t.question_id) from ${call("question_stats")} t),
        'uac', (select json_agg(t order by t.unit_id nulls first, t.attempts) from ${call("unit_attempt_counts")} t),
        'urs', (select json_agg(t order by t.unit_id nulls first, t.round_no) from ${call("unit_round_scores")} t),
        'uq', (select json_agg(t.id order by t.id) from ${call("unsolved_questions")} t))::jsonb::text;
      set role authenticated;
      savepoint f;
      select json_agg(json_build_array(r.check_rounds, r.completed_reason) order by x.o)::jsonb::text
        from (values (1, '${l1}'::uuid), (2, '${l2}'::uuid)) x(o, l), learning.finish_check_round(x.l) r;
      rollback to savepoint f;
      reset role;`;
    const out = sql(`begin;\n${seed}\n${snapshot}\n${down}\n${snapshot}\n${up}\n${snapshot}\nrollback;`, meId, "service_role");
    expect(out.message).toBeNull();
    // 행: [새 통계, 새 레슨] [옛 통계, 옛 레슨] [다시 적용한 통계, 레슨]
    expect(out.rows).toEqual([out.rows[0], out.rows[1], out.rows[0], out.rows[1], out.rows[0], out.rows[1]]);
    // 비어 있는 결과끼리 같은 것이 아님을 확인
    const stats = JSON.parse(out.rows[0]) as { qs: { question_id: string; attempt_count: number }[]; uq: string[] };
    expect(stats.uq).toEqual([q3, q4, q5].sort());
    expect([q1, q3].map((id) => stats.qs.find((r) => r.question_id === id)?.attempt_count)).toEqual([2, 1]);
    expect(JSON.parse(out.rows[1])).toEqual([[1, null], [1, "all_correct"]]);
  });

  describe("복수 선택 풀이 (사용자 세션, RLS 를 거친다)", () => {
    const qid: Record<"a" | "b" | "c" | "k", string> = { a: "", b: "", c: "", k: "" };
    let lesson: string;

    /** 복수 선택 풀이: selected_ord 는 null(MA9), 고른 선지는 attempt_choices 에 둘 이상 */
    const multiAttempt = async (questionId: string, isCorrect: boolean | null, ords: number[]) => {
      const a = await me.schema("learning").from("attempts").insert({ user_id: meId, question_id: questionId, selected_ord: null, is_correct: isCorrect, confused: false }).select("id").single();
      if (a.error) throw a.error;
      const c = await admin.schema("learning").from("attempt_choices").insert(ords.map((ord) => ({ attempt_id: a.data.id, ord })));
      if (c.error) throw c.error;
    };

    beforeAll(async () => {
      const cat = admin.schema("catalog");
      const set = (await cat.from("question_sets").insert({ subject_id: subject.id, title: `세트 ${tag}` }).select("id").single()).data!;
      const unit = (await cat.from("units").insert({ subject_id: subject.id, title: `레슨 단원 ${tag}` }).select("id").single()).data!;
      lesson = (await admin.schema("curriculum").from("lessons").insert({ subject_id: subject.id, unit_id: unit.id, title: `레슨 ${tag}`, status: "published" }).select("id").single()).data!.id;
      // a: 정답 없는 문항(정답 수 0) · b: 정답 1·3 · c: 안 푼 문항 · k: 개념 확인 정답 1·3
      const specs = [["a", null, "normal"], ["b", null, "normal"], ["c", 1, "normal"], ["k", null, "check"]] as const;
      for (const [i, [key, correct, kind]] of specs.entries()) {
        const q = await cat.from("questions").insert(kind === "check"
          ? { subject_id: subject.id, kind, lesson_id: lesson, ord: i, prompt: `지어낸 문항 ${key} ${tag}`, correct_choice: correct }
          : { subject_id: subject.id, set_id: set.id, ord: i, prompt: `지어낸 문항 ${key} ${tag}`, correct_choice: correct }).select("id").single();
        if (q.error) throw q.error;
        qid[key] = q.data.id;
        const multi = key === "b" || key === "k";
        const c = await cat.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.data.id, ord, text: `선지 ${ord}`, is_correct: multi && (ord === 1 || ord === 3) })));
        if (c.error) throw c.error;
      }
      await multiAttempt(qid.a, null, [1, 2]);
      await multiAttempt(qid.b, true, [1, 3]);
      await multiAttempt(qid.k, true, [1, 3]);
    });

    it("고른 선지가 2개인 풀이는 채점된 풀이다: 안 푼 문항에서 빠지고 회독·풀이 수에 든다", async () => {
      const l = me.schema("learning");
      const [uq, uac, urs, qs] = await Promise.all([l.rpc("unsolved_questions", { p_subject: subject.id }), l.rpc("unit_attempt_counts", { p_subject: subject.id }),
        l.rpc("unit_round_scores", { p_subject: subject.id }), l.rpc("question_stats", { p_subject: subject.id })]);
      expect([uq.error, uac.error, urs.error, qs.error]).toEqual([null, null, null, null]);
      expect(uq.data!.map((r) => r.id)).toEqual([qid.c]);
      expect([...uac.data!].sort((x, y) => x.attempts - y.attempts)).toEqual([
        { unit_id: null, attempts: 0, n: 1, n_correct: 0 },
        { unit_id: null, attempts: 1, n: 2, n_correct: 1 },
      ]);
      expect(urs.data).toEqual([{ unit_id: null, round_no: 1, n: 2, n_correct: 1 }]);
      const byId = new Map(qs.data!.map((r) => [r.question_id, r]));
      // 정답 없는 문항의 복수 선택: 채점된 풀이로 세지만 정오는 미채점(MA13)
      expect(byId.get(qid.a)).toMatchObject({ attempt_count: 1, wrong_count: 0, last_correct: null });
      expect(byId.get(qid.a)?.last_graded_at).not.toBeNull();
      expect(byId.get(qid.b)).toMatchObject({ attempt_count: 1, wrong_count: 0, last_correct: true });
      expect(byId.get(qid.k)).toMatchObject({ attempt_count: 1, last_correct: true, kind: "check" });
    });

    it("개념 확인 바퀴: 복수 선택으로 맞힌 풀이를 세어 수료한다", async () => {
      const r = await me.schema("learning").rpc("finish_check_round", { p_lesson: lesson });
      expect(r.error).toBeNull();
      expect(r.data).toMatchObject({ check_rounds: 1, completed_reason: "all_correct" });
    });
  });

  it("explain: 판정은 attempt_choices 세미조인(PK)이고 행마다 부르는 함수가 없다", () => {
    const s = randomUUID();
    const lit = (body: string) => body.replace(/\bp_subject\b/g, `'${s}'::uuid`).replace(/\bp_user\b/g, `'${meId}'::uuid`);
    for (const fn of FNS) {
      const body = sql(`select prosrc from pg_proc where oid = 'learning.${fn}'::regproc;`).rows.join("\n");
      expect(body).not.toMatch(/selected_ord/);
      const plan = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${meId}","role":"authenticated"}', true);\nexplain (costs off) ${lit(body)};`);
      expect(plan.ok, `${fn}: ${plan.message}`).toBe(true);
      const text = plan.rows.join("\n");
      expect(text, fn).toMatch(/on attempt_choices ac/);
      // 세미조인(Semi Join) 또는 판정 자리의 SubPlan(존재 검사·해시 ANY). 사용자 정의 함수 호출은 계획에 없어야 한다
      expect(text, fn).toMatch(/Semi Join|SubPlan/);
      expect(text, fn).not.toMatch(/learning\.\w+\(|catalog\.\w+\(/);
    }
    // finish_check_round(plpgsql): 세 판정 문장을 꺼내 같은 조건으로 계획을 본다
    const src = sql(`select prosrc from pg_proc where oid = 'learning.finish_check_round'::regproc;`).rows.join("\n");
    expect(src).not.toMatch(/selected_ord/);
    const stmts = src.split(";").filter((x) => x.includes("attempt_choices"));
    expect(stmts).toHaveLength(3);
    for (const st of stmts) {
      const q = st.replace(/\binto\s+[\w\s,]+?\s+from\b/, "from").replace(/\buid\b/g, `'${meId}'::uuid`).replace(/\bp_lesson\b/g, `'${s}'::uuid`);
      const plan = sql(`explain (costs off) ${q};`);
      expect(plan.ok, plan.message ?? "").toBe(true);
      const text = plan.rows.join("\n");
      expect(text).toMatch(/attempt_choices/);
      expect(text).not.toMatch(/learning\.\w+\(|catalog\.\w+\(/);
    }
  });
});
