import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

/**
 * 복수 정답 5/12 (20261225030412_multi_answer_publish_lesson): 확인 문항 비교 열쇠 불변(MA10), 레슨 반입의 복수 정답(팀장 결정 U4: 허용),
 * 재반입 keep 판정이 정답 집합을 보는지, lesson_checks 의 선지 정답 표시. 이름·문장은 지어낸 것이다.
 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const choices = (p: string, n = 4) => Array.from({ length: n }, (_, i) => ({ ord: i + 1, text: `${p} 선지 ${i + 1}`, explanation: `해설 ${i + 1}` }));
const multi = (prompt: string, correct: number[]) => ({ prompt, choices: choices(prompt), correct_choices: correct, explanation: null, tags: [], format: "markdown" });
const single = (prompt: string, correct: number) => ({ prompt, choices: choices(prompt), correct_choice: correct, explanation: null, tags: [], format: "markdown" });

// 이관 전 비교 열쇠 정의(20261213043852) 그대로: 정답 번호 하나(int)
const oldSig = (prompt: string, correct: string) => sql(String.raw`select md5(jsonb_build_array(lower(regexp_replace(coalesce('${prompt}', ''), '\s+', '', 'g')), coalesce(${correct}::int, 0),
  coalesce((select jsonb_agg(lower(regexp_replace(coalesce(t, ''), '\s+', '', 'g')) order by o) from unnest(array['A  b','C|D','e']) with ordinality as u(t, o)), '[]'::jsonb))::text)`).rows[0];
const newSig = (prompt: string, correct: string) => sql(`select curriculum.check_signature('${prompt}', ${correct}::int[], array['A  b','C|D','e'])`).rows[0];

describe("확인 문항 비교 열쇠 (MA10)", () => {
  it("정답 1개·없음은 이관 전 열쇠와 같고, 복수 정답은 순서와 무관하게 다른 열쇠다", () => {
    expect(newSig("질문  하나", "array[3]")).toBe(oldSig("질문  하나", "3"));
    expect(newSig("질문  하나", "'{}'")).toBe(oldSig("질문  하나", "null"));
    expect(newSig("질문  하나", "null")).toBe(oldSig("질문  하나", "null"));
    const both = newSig("질문  하나", "array[3,1]");
    expect(both).toBe(newSig("질문  하나", "array[1,3]"));
    expect(new Set([both, newSig("질문  하나", "array[1]"), newSig("질문  하나", "array[3]"), newSig("질문  하나", "'{}'")]).size).toBe(4);
  });
});

describe("레슨 반입의 복수 정답 (curriculum.import_lesson)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let subject: string;
  let boss: Awaited<ReturnType<typeof userDb>>;
  const mkUnit = async (title: string) => (await admin.schema("catalog").from("units").insert({ subject_id: subject, title }).select("id").single()).data!.id;
  const imp = (unit: string, questions: unknown[], dry = false) =>
    boss.db.schema("curriculum").rpc("import_lesson", {
      p_subject: subject, p_unit: unit, p_track: null as unknown as string, p_title: `복수 레슨 ${tag}`, p_body_md: "## 가\n본문",
      p_status: "published", p_page_count: 1, p_questions: questions as never, p_dry_run: dry,
    });
  const stored = (lessonId: string) =>
    sql(`select string_agg(coalesce(q.correct_choice::text, '-') || ':' || coalesce((select string_agg(c.ord::text, ',' order by c.ord) from catalog.choices c where c.question_id = q.id and c.is_correct), '') || ':' || q.needs_review, ' ' order by q.ord) from catalog.questions q where q.lesson_id = '${lessonId}'`).rows[0];

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    subject = s.id;
    boss = await userDb(`ma-lesson-admin-${tag}@example.com`, undefined, { admin: true });
  });

  it("복수 정답 확인 문항을 넣으면 선지 정답 표시·옛 열(MA9)이 맞고, 같은 집합은 keep, 다른 집합은 새 문항으로 본다", async () => {
    const u = await mkUnit(`복수 단원 ${tag}`);
    const first = await imp(u, [multi("둘 고르기", [1, 3]), single("하나 고르기", 2)]);
    expect(first.error).toBeNull();
    const id = (first.data as { lesson_id: string }).lesson_id;
    expect(stored(id)).toBe("-:1,3:false 2:2:false");
    // 같은 정답 집합(단일은 correct_choices: [2] 로 보내도 같다) → 둘 다 keep
    const same = await imp(u, [multi("둘 고르기", [3, 1]), multi("하나 고르기", [2])], true);
    expect(same.data).toMatchObject({ checks: { add: 0, keep: 2, detach: 0, delete: 0 } });
    // 정답 집합만 바뀌면 keep 이 아니다(풀이 기록의 뜻이 달라진다)
    const changed = await imp(u, [multi("둘 고르기", [1, 4]), single("하나 고르기", 2)]);
    expect(changed.data).toMatchObject({ checks: { add: 1, keep: 1, delete: 1 } });
    expect(stored(id)).toBe("-:1,4:false 2:2:false");
  });

  it("선지 수는 2~10개: 6지 복수 정답·2지 단일 정답 확인 문항이 들어가고, 1지·11지는 거부된다", async () => {
    const u = await mkUnit(`선지 수 단원 ${tag}`);
    const six = { ...multi("육지 고르기", [2, 5]), choices: choices("육지 고르기", 6) };
    const two = { ...single("이지 고르기", 2), choices: choices("이지 고르기", 2) };
    const r = await imp(u, [six, two]);
    expect(r.error).toBeNull();
    const id = (r.data as { lesson_id: string }).lesson_id;
    expect(stored(id)).toBe("-:2,5:false 2:2:false");
    expect(sql(`select string_agg(choice_count::text, ',' order by ord) from catalog.questions where lesson_id = '${id}'`).rows[0]).toBe("6,2");
    expect((await imp(u, [six, two], true)).data).toMatchObject({ checks: { add: 0, keep: 2 } });
    for (const n of [1, 11]) {
      expect((await imp(u, [{ ...single("선지 수 거부", 1), choices: choices("선지 수 거부", n) }])).error?.code).toBe("22023");
    }
  });

  it("lesson_checks 는 선지에 is_correct 를 싣고 correct_choice 는 정답 1개일 때만 번호", async () => {
    const r = await boss.db.schema("curriculum").rpc("lesson_checks", { p_subject: subject });
    expect(r.error).toBeNull();
    const q = r.data!.map((x) => x.question as { prompt: string; correct_choice: number | null; choices: { is_correct: boolean; explanation: string }[] });
    const two = q.find((x) => x.prompt === "둘 고르기")!;
    expect(two.correct_choice).toBeNull();
    expect(two.choices.map((c) => c.is_correct)).toEqual([true, false, false, true]);
    expect(two.choices[3].explanation).toBe("해설 4");
    expect(q.find((x) => x.prompt === "하나 고르기")!.correct_choice).toBe(2);
  });

  it("정답 표기 검사: 두 필드 함께·빈 목록·겹침·범위 밖·전부 정답·숫자가 아닌 원소는 거부되고 아무것도 쓰지 않는다", async () => {
    const u = await mkUnit(`검사 단원 ${tag}`);
    const bad = [
      { ...multi("검사", [1, 2]), correct_choice: 1 },
      multi("검사", []),
      multi("검사", [1, 1]),
      multi("검사", [0, 2]),
      multi("검사", [2, 5]),
      multi("검사", [1, 2, 3, 4]),
      multi("검사", ["1", 2] as unknown as number[]),
      { ...multi("검사", [1]), correct_choices: 1 },
    ];
    for (const q of bad) expect((await imp(u, [q])).error?.code, JSON.stringify(q.correct_choices)).toBe("22023");
    expect((await admin.schema("curriculum").from("lessons").select("id").eq("unit_id", u)).data).toEqual([]);
  });
});
