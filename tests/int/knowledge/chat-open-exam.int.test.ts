import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeCurriculumApi } from "@/contexts/curriculum/server";
import { chat, type KnowledgeDeps } from "@/contexts/knowledge";
import { makeKnowledgeDeps } from "@/contexts/knowledge/server";
import { makeLearningApi } from "@/contexts/learning/server";
import type { LearningApi } from "@/contexts/learning";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * D-049 끝단 검증: 실제 DB(세션 클라이언트 + RLS)와 실제 조립(makeKnowledgeDeps ← makeLearningApi)에서,
 * 진행 중 응시의 문항으로 revealAnswer:true 를 보내도 모델에 가는 프롬프트에 정답 표시·해설이 없다. 제출하면 들어간다.
 * 모델만 가짜(프롬프트를 붙잡는다) — OpenAI 를 부르지 않는다.
 */
describe("챗봇: 진행 중 응시 문항의 정답 공개 끄기", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let learning: LearningApi;
  let deps: KnowledgeDeps;
  let setId = "";
  let questionId = "";
  const prompts: string[] = [];

  beforeAll(async () => {
    subject = await tempSubject("public");
    const cat = serviceDb().schema("catalog");
    const set = await cat.from("question_sets").insert({ subject_id: subject.id, title: "지어낸 모의 시험" }).select("id").single();
    if (set.error) throw set.error;
    setId = set.data.id;
    const q = await cat.from("questions").insert({ set_id: setId, subject_id: subject.id, ord: 0, prompt: "지어낸 문항", correct_choice: 2, explanation: "SECRET_EXPLANATION" }).select("id").single();
    if (q.error) throw q.error;
    questionId = q.data.id;
    const c = await cat.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: questionId, ord, text: `보기${ord}` })));
    if (c.error) throw c.error;

    const email = "chat-open-exam@test.local";
    const u = await userDb(email);
    const user: CurrentUser = { id: u.id, email, displayName: null, isAdmin: false, aiLimit: null };
    const catalog = makeCatalogApi(u.db, user);
    learning = makeLearningApi(u.db, user, { catalog });
    deps = makeKnowledgeDeps(u.db, user, { catalog, learning, curriculum: makeCurriculumApi(u.db, user) });
    deps.chatModel = {
      complete: async ({ system, userContext }) => {
        prompts.push(`${system}\n${userContext}`);
        return "답";
      },
    };
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("응시 중에는 revealAnswer:true 여도 정답·해설이 프롬프트에 없고, 제출 뒤에는 있다", async () => {
    const s = await learning.startExam({ subjectId: subject.id, setId, durationSec: 300 });
    if (!s.ok) throw new Error(s.error);
    const input = { subjectId: subject.id, questionId, messages: [{ role: "user" as const, content: "정답이 몇 번이야?" }], revealAnswer: true };

    const during = await chat(deps, input);
    expect(during.ok).toBe(true);
    expect(prompts[0]).toContain("지어낸 문항");
    expect(prompts[0]).toContain("2) 보기2");
    expect(prompts[0]).not.toContain("(정답");
    expect(prompts[0]).not.toContain("SECRET_EXPLANATION");
    expect(prompts[0]).toContain("모의고사를 응시하는 중");

    expect((await learning.submitExam({ sittingId: s.data.sittingId })).ok).toBe(true);
    const after = await chat(deps, input);
    expect(after.ok).toBe(true);
    expect(prompts[1]).toContain("2) 보기2 (정답)");
    expect(prompts[1]).toContain("SECRET_EXPLANATION");
  });
});
