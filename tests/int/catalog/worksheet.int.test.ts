import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { buildWorksheet } from "@/contexts/learning/application/worksheet";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 문제지 인쇄(D-052): 필요한 열만 읽고, 단원 선택·개념 확인 제외·권한이 실제 DB 에서 맞는지 */
describe("문제지 읽기", () => {
  let open: Awaited<ReturnType<typeof tempSubject>>;
  let hidden: Awaited<ReturnType<typeof tempSubject>>;
  let unitIds: string[] = [];
  let hiddenQuestionId = "";
  let reader: Awaited<ReturnType<typeof userDb>>;
  const tag = Date.now().toString(36);

  beforeAll(async () => {
    open = await tempSubject("public");
    hidden = await tempSubject("restricted");
    const c = serviceDb().schema("catalog");
    const { data: units, error: uErr } = await c.from("units").insert([{ subject_id: open.id, no: 1, title: `단원 가 ${tag}`, sort: 1 }, { subject_id: open.id, no: 2, title: `단원 나 ${tag}`, sort: 2 }]).select("id, sort");
    if (uErr) throw uErr;
    unitIds = units.sort((a, b) => a.sort - b.sort).map((u) => u.id);
    const { data: set } = await c.from("question_sets").insert({ subject_id: open.id, title: `세트 ${tag}` }).select("id").single();
    const mk = async (ord: number, unit_id: string, kind: "normal" | "check") => {
      const { data, error } = await c.from("questions").insert({ subject_id: open.id, set_id: kind === "normal" ? set!.id : null, unit_id, ord, kind, prompt: `지어낸 질문 ${ord} ${tag}`, correct_choice: 2, choice_count: 4, explanation: `지어낸 해설 ${ord}` }).select("id").single();
      if (error) throw error;
      await c.from("choices").insert([1, 2, 3, 4].map((o) => ({ question_id: data.id, ord: o, text: `선지 ${o}`, explanation: o === 1 ? "선지 해설" : null })));
    };
    await mk(1, unitIds[1], "normal");
    await mk(2, unitIds[0], "normal");
    await mk(3, unitIds[0], "check");
    const { data: hset } = await c.from("question_sets").insert({ subject_id: hidden.id, title: `숨은 세트 ${tag}` }).select("id").single();
    const { data: hu, error: huErr } = await c.from("units").insert({ subject_id: hidden.id, no: 1, title: `숨은 단원 ${tag}`, sort: 1 }).select("id").single();
    if (huErr) throw huErr;
    const { data: hq, error: hErr } = await c.from("questions").insert({ subject_id: hidden.id, set_id: hset!.id, unit_id: hu.id, ord: 1, prompt: `숨은 질문 ${tag}`, correct_choice: 1, choice_count: 4 }).select("id").single();
    if (hErr) throw hErr;
    hiddenQuestionId = hq!.id;
    reader = await userDb(`worksheet-reader-${tag}@example.com`);
  });
  afterAll(async () => {
    await open?.cleanup();
    await hidden?.cleanup();
  });

  const api = () => makeCatalogApi(reader.db, { id: reader.id, email: "", displayName: null, isAdmin: false, aiLimit: null }, { ai: null });

  it("과목 전체: 단원 순서, 개념 확인 제외, 선지와 정답·해설이 실린다", async () => {
    const r = await buildWorksheet(api(), { subjectId: open.id, unitIds: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.questions.map((q) => q.prompt)).toEqual([`지어낸 질문 2 ${tag}`, `지어낸 질문 1 ${tag}`]);
    expect(r.data.questions[0]).toMatchObject({ correctChoice: 2, explanation: "지어낸 해설 2", unitId: unitIds[0] });
    expect(r.data.questions[0].choices.map((c) => c.text)).toEqual(["선지 1", "선지 2", "선지 3", "선지 4"]);
    expect(r.data.questions[0].choices[0].explanation).toBe("선지 해설");
  });

  it("고른 단원만", async () => {
    const r = await buildWorksheet(api(), { subjectId: open.id, unitIds: [unitIds[1]] });
    expect(r.ok && r.data.questions.map((q) => q.prompt)).toEqual([`지어낸 질문 1 ${tag}`]);
  });

  it("권한 없는 제한 과목은 빈 문제지 (RLS)", async () => {
    const r = await buildWorksheet(api(), { subjectId: hidden.id, unitIds: [] });
    expect(r.ok && r.data.questions).toEqual([]);
    expect(JSON.stringify(r)).not.toContain("숨은 질문");
    // 단원이 있어도 권한이 없으면 문항 조회까지 막힌다: 인쇄 조회 자체가 빈 목록이어야 한다
    expect(await api().printQuestionsByIds([hiddenQuestionId])).toEqual([]);
    expect(await api().listUnits(hidden.id)).toEqual([]);
  });
});
