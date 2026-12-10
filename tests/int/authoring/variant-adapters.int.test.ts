/**
 * 조각 16b 변형 어댑터 통합 테스트 (로컬 Supabase 전용). 사용자 세션 + RLS 로 원 문항 읽기·기록 확인을 확인한다.
 */
import { afterAll, describe, expect, it } from "vitest";
import { makeCatalogApi, personalCatalog } from "@/contexts/catalog/server";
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
      const { data, error } = await admin.schema("catalog").from("questions").insert({ set_id: set.data.id, subject_id: subjectId, ord: 1, prompt, choice_count: 4, correct_choice: 1 }).select("id").single();
      if (error) throw error;
      await admin.schema("catalog").from("choices").insert(["가", "나", "다", "라"].map((text, i) => ({ question_id: data.id, ord: i + 1, text })));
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

  it("남의 개인 과목 문항은 읽히지 않고, 내 풀이 기록이 있으면 hasRecords 는 true", async () => {
    const stamp = `${Date.now()}`;
    const pub = await tempSubject("public");
    cleanups.push(pub.cleanup);
    const owner = await userDb(`variant-owner-${stamp}@example.test`);
    const other = await userDb(`variant-other-${stamp}@example.test`);
    const asUser = (u: { id: string }, email: string) => ({ id: u.id, email, displayName: null, isAdmin: false, aiLimit: null });
    const ownerUser = asUser(owner, `variant-owner-${stamp}@example.test`);
    const otherUser = asUser(other, `variant-other-${stamp}@example.test`);

    // 소유자가 개인 과목에 문항 하나를 만든다
    const sub = await personalCatalog(owner.db).ensurePersonalSubject(pub.id);
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;
    const added = await personalCatalog(owner.db).addPersonalQuestions({
      subjectId: sub.data, setTitle: "변형", unitPath: [],
      items: [{ prompt: "개인 문항", choices: [{ text: "가" }, { text: "나" }, { text: "다" }, { text: "라" }], correct: 1, difficulty: 2 }],
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const qid = added.data.inserted[0];

    // 소유자는 읽고(isPersonal), 다른 사용자는 0건
    const mine = await catalogQuestionReader(makeCatalogApi(owner.db, ownerUser)).getQuestions([qid]);
    expect(mine.ok && mine.data.map((x) => x.id)).toEqual([qid]);
    expect(mine.ok && mine.data[0].isPersonal).toBe(true);
    const theirs = await catalogQuestionReader(makeCatalogApi(other.db, otherUser)).getQuestions([qid]);
    expect(theirs).toEqual({ ok: true, data: [] });

    // 소유자가 메모를 남기면 기록 있음, 다른 사용자에게는 없음
    const ownerCatalog = makeCatalogApi(owner.db, ownerUser);
    const ownerLearning = makeLearningApi(owner.db, ownerUser, { catalog: ownerCatalog });
    const noted = await ownerLearning.saveNote(qid, "메모");
    expect(noted.ok).toBe(true);
    expect(await learningRecords(ownerLearning).hasRecords([qid])).toEqual({ ok: true, data: { [qid]: true } });
    const otherLearning = makeLearningApi(other.db, otherUser, { catalog: makeCatalogApi(other.db, otherUser) });
    expect(await learningRecords(otherLearning).hasRecords([qid])).toEqual({ ok: true, data: { [qid]: false } });
  });
});
