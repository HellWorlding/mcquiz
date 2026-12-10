/**
 * 조각 16b 변형 어댑터 통합 테스트 (로컬 Supabase 전용). 사용자 세션 + RLS 로 원 문항 읽기·기록 확인을 확인한다.
 * 단가 표는 비어 있으므로 makeVariantDeps 는 price_unknown 이다 — 어댑터는 개별로 만든다.
 */
import { afterAll, describe, expect, it } from "vitest";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { catalogQuestionReader, learningRecords } from "@/contexts/authoring/infrastructure/variant-adapters";
import { serviceDb, tempSubject, userDb } from "../helpers";

const admin = serviceDb();
const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const c of cleanups.reverse()) await c();
});

describe("변형 어댑터 (실제 DB)", () => {
  it("읽을 수 있는 공개 과목 문항은 읽고, 읽을 수 없는 과목 문항은 빠진다. 기록은 없다", async () => {
    const stamp = `${Date.now()}`;
    const pub = await tempSubject("public");
    const priv = await tempSubject("restricted");
    cleanups.push(pub.cleanup, priv.cleanup);
    const u = await userDb(`variant-adapter-${stamp}@example.test`);
    const mk = async (subjectId: string, prompt: string) => {
      const set = await admin.schema("catalog").from("question_sets").insert({ subject_id: subjectId, title: "t" }).select("id").single();
      if (set.error) throw set.error;
      const { data, error } = await admin.schema("catalog").from("questions").insert({ set_id: set.data.id, subject_id: subjectId, ord: 1, prompt, choice_count: 2, correct_choice: 1 }).select("id").single();
      if (error) throw error;
      await admin.schema("catalog").from("choices").insert([{ question_id: data.id, ord: 1, text: "가" }, { question_id: data.id, ord: 2, text: "나" }]);
      return data.id;
    };
    const a = await mk(pub.id, "공개 문항");
    const b = await mk(priv.id, "비공개 문항");
    const user = { id: u.id, email: `variant-adapter-${stamp}@example.test`, displayName: null, isAdmin: false, aiLimit: null };
    const catalog = makeCatalogApi(u.db, user);
    const r = await catalogQuestionReader(catalog).getQuestions([a, b]);
    expect(r.ok && r.data.map((x) => x.id)).toEqual([a]);
    expect(r.ok && r.data[0]).toMatchObject({ subjectName: pub.name, correctIndex: 0, isPersonal: false, passage: false });
    const rec = await learningRecords(makeLearningApi(u.db, user, { catalog })).hasRecords([a]);
    expect(rec).toEqual({ ok: true, data: { [a]: false } });
  });
});
