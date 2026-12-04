import { err, ok, type Result } from "@/shared/result";
import { aiModeFor, type AiMode } from "../domain/ai-mode";
import { buildChatPrompt, CHAT_HISTORY_TURNS, CHAT_MAX_CHARS, historyToMessages, hitsToChatSources, lastUserMessage, passagesText, questionContextText, type ChatLang, type ChatMessage, type ChatSource } from "../domain/chat";
import { plainText } from "../domain/plain";
import { computeQuota, consumeQuota, quotaExceededMessage, quotaLimit, quotaWindowStart, type AiQuota } from "../domain/quota";
import { message, requireUser } from "./guards";
import type { ChatModel, ChatModelInput, KnowledgeDeps } from "./ports";
import { searchSources } from "./search";

export type ChatInput = {
  subjectId: string;
  questionId: string | null;
  messages: ChatMessage[];
  /** false 면 아직 답을 고르기 전: 정답을 직접 말하지 않고 힌트로만 */
  revealAnswer?: boolean;
  /** 화면에 보인 선지의 원본 ord 순서 */
  choiceOrder?: number[];
  lang?: ChatLang;
};
export type ChatReply = { answer: string; sources: ChatSource[]; quota: AiQuota; mode: AiMode };
/**
 * 스트리밍 챗봇(/api/chat)이 내는 이벤트. 한 줄에 JSON 하나(ndjson).
 * delta 가 0개 이상 온 뒤 done 또는 error 한 줄로 끝난다. delta 는 모델 원문 조각이고, done.answer 는 plainText 를 거친 최종 답
 */
export type ChatStreamEvent = { type: "delta"; text: string } | ({ type: "done" } & ChatReply) | { type: "error"; message: string };
/** /api/chat 요청 본문 (chatAction 입력과 같다. 언어는 서버가 쿠키로 정한다) */
export type ChatRequest = Omit<ChatInput, "lang">;
export type ChatContext = { mode: AiMode; quota: AiQuota; aiEnabled: boolean; history: ChatMessage[] };

/** K5. 사용자의 현재 한도 (12시간 창) */
export async function aiQuota(deps: KnowledgeDeps, user: NonNullable<KnowledgeDeps["user"]>): Promise<AiQuota> {
  const now = deps.now();
  const stamps = await deps.chatLogs.timestampsSince(user.id, quotaWindowStart(now).toISOString());
  return computeQuota(now, stamps, quotaLimit(user));
}

export async function aiMode(deps: KnowledgeDeps, subjectId: string): Promise<AiMode> {
  return aiModeFor(await deps.sources.countBySubject(subjectId));
}

/** 채팅을 열 때: 남은 횟수, 과목의 AI 모드, 이 문항으로 전에 나눈 대화(최근 6건). 로그인 필요 */
export async function chatContext(deps: KnowledgeDeps, subjectId: string, questionId?: string | null): Promise<Result<ChatContext>> {
  const g = requireUser(deps);
  if (!g.ok) return g;
  try {
    const [quota, mode] = await Promise.all([aiQuota(deps, g.data), aiMode(deps, subjectId)]);
    const history = questionId ? historyToMessages(await deps.chatLogs.recentForQuestion(g.data.id, questionId, 6), plainText) : [];
    return ok({ quota, mode, aiEnabled: deps.chatModel !== null, history });
  } catch (e) {
    return err(message(e));
  }
}

/** 모델을 부르기 직전까지 준비된 것 */
export type PreparedChat = {
  user: NonNullable<KnowledgeDeps["user"]>;
  model: ChatModel;
  subjectId: string;
  questionId: string | null;
  question: string;
  quota: AiQuota;
  mode: AiMode;
  sources: ChatSource[];
  modelInput: ChatModelInput;
};

/** 로그인·AI 켜짐·질문·한도를 확인하고, 모드·문항 맥락·자료 검색으로 프롬프트까지 만든다 */
export async function prepareChat(deps: KnowledgeDeps, input: ChatInput): Promise<Result<PreparedChat>> {
  const g = requireUser(deps);
  if (!g.ok) return g;
  const user = g.data;
  const model = deps.chatModel;
  if (!model) return err("AI 기능이 꺼져 있습니다 (OPENAI_API_KEY 없음). 근거 찾기는 AI 없이도 됩니다.");
  const last = lastUserMessage(input.messages);
  if (!last?.content.trim()) return err("질문을 입력하세요.");
  if (last.content.length > CHAT_MAX_CHARS) return err(`질문이 너무 깁니다 (${CHAT_MAX_CHARS.toLocaleString()}자 이내).`);
  try {
    const quota = await aiQuota(deps, user);
    if (quota.remaining <= 0) return err(quotaExceededMessage(quota));
    const mode = await aiMode(deps, input.subjectId);
    const reveal = input.revealAnswer !== false;

    let context = "";
    let unitIds: string[] | null = null;
    if (input.questionId) {
      const q = await deps.catalog.questionById(input.questionId);
      if (q) {
        context = questionContextText(q, reveal, input.choiceOrder);
        if (q.unitId) unitIds = [q.unitId];
      }
    }
    const hits = mode === "grounded" ? await searchSources(deps, { subjectId: input.subjectId, unitIds, query: `${last.content} ${context}`, limit: 8 }) : [];
    const prompt = buildChatPrompt({ mode, lang: input.lang ?? "ko", reveal, context, passages: passagesText(hits) });
    return ok({
      user,
      model,
      subjectId: input.subjectId,
      questionId: input.questionId,
      question: last.content.trim(),
      quota,
      mode,
      sources: hitsToChatSources(hits),
      modelInput: { system: prompt.system, userContext: prompt.userContext, messages: input.messages.slice(-CHAT_HISTORY_TURNS) },
    });
  } catch (e) {
    return err(message(e));
  }
}

/** 모델 원문을 평문으로 바꿔 기록(한도 1회 소비)하고 답을 돌려준다 */
export async function recordChat(deps: KnowledgeDeps, p: PreparedChat, rawAnswer: string): Promise<Result<ChatReply>> {
  const answer = plainText(rawAnswer) || "답을 만들지 못했습니다.";
  try {
    await deps.chatLogs.insert({ userId: p.user.id, subjectId: p.subjectId, questionId: p.questionId, question: p.question, answer, sources: p.sources.map((s) => ({ label: s.label, page: s.page })) });
  } catch (e) {
    return err(message(e));
  }
  return ok({ answer, sources: p.sources, mode: p.mode, quota: consumeQuota(p.quota) });
}

/**
 * K5. 챗봇. grounded 과목은 질문(과 문항 맥락)으로 자료를 검색한 뒤 찾은 조각만 근거로 답하고 출처를 돌려준다.
 * open 과목은 AI 의 일반 지식으로 답한다. 한도를 넘으면 거부. 로그인 필요
 */
export async function chat(deps: KnowledgeDeps, input: ChatInput): Promise<Result<ChatReply>> {
  const p = await prepareChat(deps, input);
  if (!p.ok) return p;
  let raw: string;
  try {
    raw = await p.data.model.complete(p.data.modelInput);
  } catch (e) {
    return err(`AI 호출 실패: ${message(e)}`);
  }
  return recordChat(deps, p.data, raw);
}

/**
 * K5. 챗봇 스트리밍. chat 과 같은 규칙으로 delta 를 내고 done 으로 끝난다. 실패는 error 한 줄.
 * 기록은 정확히 한 번: 모델이 도중에 실패하거나 호출자가 return() 으로 닫아도 그때까지 받은 부분 답을 기록한다(한도 회피 방지).
 * 받은 글자가 없으면 기록하지 않는다
 */
export async function* chatStream(deps: KnowledgeDeps, input: ChatInput): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const p = await prepareChat(deps, input);
  if (!p.ok) {
    yield { type: "error", message: p.error };
    return;
  }
  const prep = p.data;
  let raw = "";
  let recorded = false;
  const recordPartial = async () => {
    if (recorded || !plainText(raw)) return;
    recorded = true;
    await recordChat(deps, prep, raw);
  };
  try {
    try {
      if (prep.model.stream) {
        for await (const text of prep.model.stream(prep.modelInput)) {
          if (!text) continue;
          raw += text;
          yield { type: "delta", text };
        }
      } else {
        raw = await prep.model.complete(prep.modelInput);
        if (raw) yield { type: "delta", text: raw };
      }
    } catch (e) {
      await recordPartial();
      yield { type: "error", message: `AI 호출 실패: ${message(e)}` };
      return;
    }
    recorded = true;
    const r = await recordChat(deps, prep, raw);
    yield r.ok ? { type: "done", ...r.data } : { type: "error", message: r.error };
  } finally {
    // 호출자가 delta 를 받던 중에 닫은 경우
    await recordPartial();
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** /api/chat 요청 본문 검사. 모르는 키는 버린다 */
export function parseChatRequest(body: unknown): Result<ChatRequest> {
  const bad = (why: string) => err(`잘못된 요청입니다 (${why}).`);
  if (!isObj(body)) return bad("본문");
  const { subjectId, questionId, revealAnswer, choiceOrder, messages } = body;
  if (typeof subjectId !== "string" || !subjectId) return bad("subjectId");
  if (questionId !== undefined && questionId !== null && typeof questionId !== "string") return bad("questionId");
  if (revealAnswer !== undefined && typeof revealAnswer !== "boolean") return bad("revealAnswer");
  if (choiceOrder !== undefined && !(Array.isArray(choiceOrder) && choiceOrder.every((n) => Number.isInteger(n)))) return bad("choiceOrder");
  if (!Array.isArray(messages)) return bad("messages");
  const msgs: ChatMessage[] = [];
  for (const m of messages) {
    if (!isObj(m) || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return bad("messages");
    msgs.push({ role: m.role, content: m.content });
  }
  return ok({
    subjectId,
    questionId: questionId || null,
    messages: msgs,
    ...(revealAnswer !== undefined ? { revealAnswer } : {}),
    ...(choiceOrder !== undefined ? { choiceOrder: choiceOrder as number[] } : {}),
  });
}
