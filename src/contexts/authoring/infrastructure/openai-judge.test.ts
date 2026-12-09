import { describe, expect, it, vi } from "vitest";
import { env } from "@/shared/env";
import type { GeneratedItem } from "../domain/generated-item";
import { parseJudgeResponse } from "../domain/judge-response";
import { decideVerdict } from "../domain/verdict";
import type { OpenAIResponseLike, OpenAIResponsesClient } from "./openai-client";
import { openaiJudge } from "./openai-judge";
import { PROMPT_VERSION, toBlindJudgeItem } from "./openai-prompts";

const secretItem: GeneratedItem = {
  prompt: "HTTP 상태 코드 중 영구 이동을 뜻하는 것은?",
  choices: [
    { text: "200 OK", explanation: "SECRET_CHOICE_EXP_0" },
    { text: "301 Moved Permanently", explanation: "SECRET_CHOICE_EXP_1" },
    { text: "404 Not Found", explanation: "SECRET_CHOICE_EXP_2" },
    { text: "500 Internal Server Error", explanation: "SECRET_CHOICE_EXP_3" },
  ],
  correctIndex: 1,
  explanation: "SECRET_OVERALL_EXPLANATION",
  difficulty: 2,
  hint: "SECRET_HINT_VALUE",
  conceptKey: "SECRET_CONCEPT_KEY",
  evidenceChunkIds: ["22222222-2222-4222-8222-222222222222"],
};

const okWire = {
  solvedIndex: 1, uniqueAnswer: true, distractorsPlausible: true,
  evidenceSupports: null, difficultyEstimate: 2, explanationConsistent: true, passageDependent: null, notes: null,
};

const mockClient = (impl: () => Promise<OpenAIResponseLike>) => {
  const create = vi.fn(impl);
  return { client: { responses: { create } } as OpenAIResponsesClient, create };
};

describe("openaiJudge", () => {
  it("정상 라운드트립: evidenceSupports·passageDependent 의 null 을 보존하고 notes=null 은 생략해 판정을 통과한다", async () => {
    const { client, create } = mockClient(async () => ({ status: "completed", output_text: JSON.stringify(okWire), usage: { input_tokens: 210, output_tokens: 95 } }));
    const res = await openaiJudge({ client, timeoutMs: 8_000, maxRetries: 0 }).judge({ item: secretItem, evidence: [], promptVersion: PROMPT_VERSION, model: "gpt-test-judge" });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.usage).toEqual({ inputTokens: 210, outputTokens: 95 });
    expect(res.data.raw).toMatchObject({ evidenceSupports: null, passageDependent: null });
    expect("notes" in (res.data.raw as Record<string, unknown>)).toBe(false);

    const parsed = parseJudgeResponse(res.data.raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(decideVerdict({ correctIndex: secretItem.correctIndex, targetDifficulty: 2, hasEvidence: false, isPassage: false }, parsed.data)).toEqual({ pass: true });

    const [body, reqOpts] = create.mock.calls[0] as unknown as [{ text: { format: Record<string, unknown> } }, Record<string, unknown>];
    expect(body.text.format).toMatchObject({ type: "json_schema", name: "authoring_judge_verdict", strict: true });
    expect(reqOpts).toEqual({ timeout: 8_000, maxRetries: 0 });
  });

  it("블라인드 검증 불변식: 정답·해설·선지해설·힌트·개념키·근거ID 가 전혀 노출되지 않고 선지 순서가 유지된다", async () => {
    expect(toBlindJudgeItem(secretItem)).toEqual({ prompt: secretItem.prompt, choices: secretItem.choices.map((c) => ({ text: c.text })) });

    const captured: string[] = [];
    const client: OpenAIResponsesClient = {
      responses: {
        create: async (body) => {
          captured.push(JSON.stringify(body.input));
          return { status: "completed", output_text: JSON.stringify({ ...okWire, notes: "검토 완료" }) };
        },
      },
    };

    const r1 = await openaiJudge({ client }).judge({ item: secretItem, evidence: [], promptVersion: PROMPT_VERSION, model: "gpt-test-judge" });
    await openaiJudge({ client }).judge({ item: { ...secretItem, correctIndex: 3 }, evidence: [], promptVersion: PROMPT_VERSION, model: "gpt-test-judge" });

    expect(r1.ok && (r1.data.raw as Record<string, unknown>).notes).toBe("검토 완료");
    // correctIndex 가 달라져도 모델에 전달되는 입력은 완전히 동일해야 한다
    expect(captured[0]).toBe(captured[1]);

    const sent = captured[0];
    for (const s of ["SECRET_OVERALL_EXPLANATION", "SECRET_CHOICE_EXP_0", "SECRET_CHOICE_EXP_1", "SECRET_CHOICE_EXP_2", "SECRET_CHOICE_EXP_3", "SECRET_HINT_VALUE", "SECRET_CONCEPT_KEY", "22222222-2222-4222-8222-222222222222"]) {
      expect(sent).not.toContain(s);
    }
    const positions = secretItem.choices.map((c, i) => sent.indexOf(`[${i}] ${c.text}`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("지원하지 않는 promptVersion 이면 0회 호출로 err, API 키 없으면 예외 없이 err", async () => {
    const { client, create } = mockClient(async () => ({ output_text: "{}" }));
    expect((await openaiJudge({ client }).judge({ item: secretItem, evidence: [], promptVersion: "v0", model: "gpt-test-judge" })).ok).toBe(false);
    expect(create).not.toHaveBeenCalled();

    const prev = env.openaiApiKey;
    env.openaiApiKey = "";
    try {
      expect((await openaiJudge().judge({ item: secretItem, evidence: [], promptVersion: PROMPT_VERSION, model: "gpt-test-judge" })).ok).toBe(false);
    } finally {
      env.openaiApiKey = prev;
    }
  });
});
