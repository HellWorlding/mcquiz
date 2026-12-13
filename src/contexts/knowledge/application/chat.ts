import { err, ok, type Result } from "@/shared/result";
import { aiModeFor, type AiMode } from "../domain/ai-mode";
import { answerDisclosure, buildChatPrompt, buildDialoguePrompt, lessonContextText, CHAT_HISTORY_TURNS, CHAT_MAX_CHARS, historyToMessages, hitsToChatSources, lastUserMessage, passagesText, questionContextText, type ChatLang, type ChatMessage, type ChatSource } from "../domain/chat";
import { plainText } from "../domain/plain";
import { computeQuota, quotaAfterCharge, quotaExceededMessage, quotaLimit, quotaWindowStart, type AiQuota } from "../domain/quota";
import { message, requireUser } from "./guards";
import type { ChatModel, ChatModelInput, DialogueLessonRef, KnowledgeDeps } from "./ports";
import { searchSources } from "./search";

export type ChatInput = {
  subjectId: string;
  questionId: string | null;
  messages: ChatMessage[];
  /** false 면 아직 답을 고르기 전: 정답을 직접 말하지 않고 힌트로만. 진행 중인 모의고사 응시의 문항이면 서버가 이 값을 무시하고 정답을 뺀다 */
  revealAnswer?: boolean;
  /** 화면에 보인 선지의 원본 ord 순서 */
  choiceOrder?: number[];
  /** 레슨 문답(dialogue) 모드: 이 레슨 본문과 그 단원의 자료를 맥락으로 AI 가 질문하고 학습자 답을 짚는다. questionId 와 함께 쓰지 않는다 */
  lessonId?: string | null;
  lang?: ChatLang;
};
export type ChatReply = { answer: string; sources: ChatSource[]; quota: AiQuota; mode: AiMode };
/**
 * 스트리밍 챗봇(/api/chat)이 내는 이벤트. 한 줄에 JSON 하나(ndjson).
 * delta 가 0개 이상 온 뒤 done 또는 error 한 줄로 끝난다. delta 는 모델 원문 조각이고, done.answer 는 plainText 를 거친 최종 답
 */
export type ChatStreamEvent =
  | { type: "delta"; text: string }
  | ({ type: "done" } & ChatReply)
  /** quota 는 사용량을 남긴 뒤의 실패에는 항상 실린다(원장 기준). 준비 단계·기록 실패·consume 실패에는 없다 → 화면이 다시 읽는다 */
  | { type: "error"; message: string; quota?: AiQuota };
export type ChatStreamOptions = {
  /** 이 신호가 오면 모델 호출을 끊는다 (라우트의 req.signal) */
  signal?: AbortSignal;
  /** 시작부터 이 시간(ms)이 지나면 모델을 끊고 받은 데까지 기록한다. 플랫폼 상한(maxDuration)보다 짧게 */
  deadlineMs?: number;
};
export const CHAT_STREAM_DEADLINE_MS = 50_000;
/** 첫 글자 전에 사용자가 닫았을 때 기록에 남기는 답 (차감 유지) */
export const CHAT_CLOSED_EARLY_ANSWER = "(답을 받기 전에 닫았습니다)";
export const CHAT_DEADLINE_MESSAGE = "답이 너무 길어 중간에 끊었습니다. 받은 데까지 보여 줍니다.";
const CHAT_CANCELLED_MESSAGE = "요청이 취소되었습니다.";
export const CHAT_LOG_FAILED_MESSAGE = "AI 기록을 만들지 못했습니다.";
/** 답 채우기(complete)가 실패하면 이만큼 기다렸다가 같은 기록 id 로 한 번 더 */
export const CHAT_COMPLETE_RETRY_MS = 300;
/** /api/chat 요청 본문 (chatAction 입력과 같다. 언어는 서버가 쿠키로 정한다) */
export type ChatRequest = Omit<ChatInput, "lang">;
export type ChatContext = { mode: AiMode; quota: AiQuota; aiEnabled: boolean; history: ChatMessage[] };
/** 레슨이 없거나, 읽을 권한이 없거나(제한 과목 비멤버), 학습자에게 초안이거나, 다른 과목의 레슨일 때. 어느 경우인지 밝히지 않는다 */
export const LESSON_DIALOGUE_DENIED = "레슨을 찾을 수 없거나 읽을 권한이 없습니다.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 레슨 id 형식 검사 (순수) */
export const isUuid = (v: string): boolean => UUID.test(v);
const LESSON_WITH_QUESTION = "레슨 문답에는 문항을 함께 보낼 수 없습니다.";

/** 문답할 레슨. curriculum 이 RLS 로 읽은 결과가 없거나 요청한 과목의 레슨이 아니면 거부한다 (사용량·기록을 남기기 전) */
async function dialogueLesson(deps: KnowledgeDeps, subjectId: string, lessonId: string): Promise<Result<DialogueLessonRef>> {
  // uuid 모양이 아니면 DB 오류 문구 대신 같은 거부 문구로 (조회도 하지 않는다)
  if (!isUuid(lessonId)) return err(LESSON_DIALOGUE_DENIED);
  const lesson = await deps.curriculum.lessonForDialogue(lessonId);
  if (!lesson || lesson.subjectId !== subjectId) return err(LESSON_DIALOGUE_DENIED);
  return ok(lesson);
}

/** K5. 사용자의 현재 한도 (12시간 창). 대화 기록이 아니라 지울 수 없는 사용량(ai_usage)으로 센다 (D-035) */
export async function aiQuota(deps: KnowledgeDeps, user: NonNullable<KnowledgeDeps["user"]>): Promise<AiQuota> {
  const now = deps.now();
  const stamps = await deps.aiUsage.timestampsSince(user.id, quotaWindowStart(now).toISOString());
  return computeQuota(now, stamps, quotaLimit(user));
}

/** DB 가 한도에 닿았다고 거절했을 때(동시 요청) 안내 문구. 최신 한도로 쓰고, 못 읽으면 준비 때 것으로 */
async function limitReachedMessage(deps: KnowledgeDeps, p: PreparedChat): Promise<string> {
  try {
    return quotaExceededMessage(await aiQuota(deps, p.user));
  } catch {
    return quotaExceededMessage(p.quota);
  }
}

export async function aiMode(deps: KnowledgeDeps, subjectId: string): Promise<AiMode> {
  return aiModeFor(await deps.sources.countBySubject(subjectId));
}

/**
 * 채팅을 열 때: 남은 횟수, 과목의 AI 모드, 이 문항으로 전에 나눈 대화(최근 6건). 로그인 필요.
 * lessonId 를 주면(레슨 문답) 그 레슨을 읽을 수 있는지 먼저 확인하고, 지난 대화는 불러오지 않는다(기록에 레슨 연결이 없다)
 */
export async function chatContext(deps: KnowledgeDeps, subjectId: string, questionId?: string | null, lessonId?: string | null): Promise<Result<ChatContext>> {
  const g = requireUser(deps);
  if (!g.ok) return g;
  try {
    if (lessonId) {
      if (questionId) return err(LESSON_WITH_QUESTION);
      const lesson = await dialogueLesson(deps, subjectId, lessonId);
      if (!lesson.ok) return lesson;
    }
    const [quota, mode] = await Promise.all([aiQuota(deps, g.data), aiMode(deps, subjectId)]);
    // 응시 중 문항의 지난 대화에는 응시 전 답변이 정답·해설을 담았을 수 있으므로 보여 주지 않는다 (D-049). 확인 실패는 catch 로 요청 실패
    const hidden = questionId ? await deps.learning.questionInOpenExam(questionId) : false;
    const history = questionId && !hidden ? historyToMessages(await deps.chatLogs.recentForQuestion(g.data.id, questionId, 6), plainText) : [];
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
  if (input.lessonId && input.questionId) return err(LESSON_WITH_QUESTION);
  try {
    // 레슨 문답: 레슨을 읽을 수 없으면 한도·검색·기록·차감 전에 거부한다
    let lesson: DialogueLessonRef | null = null;
    if (input.lessonId) {
      const l = await dialogueLesson(deps, input.subjectId, input.lessonId);
      if (!l.ok) return l;
      lesson = l.data;
    }
    const quota = await aiQuota(deps, user);
    if (quota.remaining <= 0) return err(quotaExceededMessage(quota));
    const mode = await aiMode(deps, input.subjectId);
    if (lesson) return ok(await prepareDialogue(deps, { input, user, model, quota, mode, lesson, question: last.content }));
    let disclosure = answerDisclosure(input.revealAnswer !== false, false);

    let context = "";
    let unitIds: string[] | null = null;
    let openExam = false;
    if (input.questionId) {
      const q = await deps.catalog.questionById(input.questionId);
      if (q) {
        // 응시 규칙(D-049): 이 사용자의 진행 중 응시에 든 문항이면 클라이언트가 revealAnswer:true 를 보내도 정답·해설을 넣지 않는다.
        // 확인이 실패하면(예외) 아래 catch 로 요청 전체가 실패한다 — 정답을 넣은 채 진행하지 않는다
        openExam = await deps.learning.questionInOpenExam(q.id);
        disclosure = answerDisclosure(input.revealAnswer !== false, openExam);
        context = questionContextText(q, disclosure, input.choiceOrder);
        if (q.unitId) unitIds = [q.unitId];
      }
    }
    const hits = mode === "grounded" ? await searchSources(deps, { subjectId: input.subjectId, unitIds, query: `${last.content} ${context}`, limit: 8 }) : [];
    const prompt = buildChatPrompt({ mode, lang: input.lang ?? "ko", disclosure, context, passages: passagesText(hits) });
    return ok({
      user,
      model,
      subjectId: input.subjectId,
      questionId: input.questionId,
      question: last.content.trim(),
      quota,
      mode,
      sources: hitsToChatSources(hits),
      // 응시 중 문항이면 이전 턴(응시 전 답변)을 모델에 다시 보내지 않고 마지막 질문만 보낸다
      modelInput: { system: prompt.system, userContext: prompt.userContext, messages: openExam ? [last] : input.messages.slice(-CHAT_HISTORY_TURNS) },
    });
  } catch (e) {
    return err(message(e));
  }
}

/** 레슨 문답 프롬프트: [레슨] 본문 + (grounded 면) 그 레슨 단원의 자료 검색 결과. 사용량·기록 규칙은 일반 채팅과 같다 */
async function prepareDialogue(
  deps: KnowledgeDeps,
  a: { input: ChatInput; user: PreparedChat["user"]; model: ChatModel; quota: AiQuota; mode: AiMode; lesson: DialogueLessonRef; question: string },
): Promise<PreparedChat> {
  const { input, lesson, mode } = a;
  const hits = mode === "grounded" ? await searchSources(deps, { subjectId: input.subjectId, unitIds: [lesson.unitId], query: `${a.question} ${lesson.title}`, limit: 8 }) : [];
  const prompt = buildDialoguePrompt({ mode, lang: input.lang ?? "ko", lesson: lessonContextText(lesson), passages: passagesText(hits) });
  return {
    user: a.user,
    model: a.model,
    subjectId: input.subjectId,
    questionId: null,
    question: a.question.trim(),
    quota: a.quota,
    mode,
    sources: hitsToChatSources(hits),
    modelInput: { system: prompt.system, userContext: prompt.userContext, messages: input.messages.slice(-CHAT_HISTORY_TURNS) },
  };
}

type LogSources = { label: string; page: number | null }[];
const logSources = (p: PreparedChat): LogSources => p.sources.map((s) => ({ label: s.label, page: s.page }));

/** 먼저 남긴 기록에 답을 채운다. 실패하면 CHAT_COMPLETE_RETRY_MS 뒤 같은 id 로 1회 더. 끝내 실패해도 답은 돌려주고 차감은 유지(로그만) */
async function completeLog(deps: KnowledgeDeps, logId: string, done: { answer: string; sources: LogSources }): Promise<void> {
  try {
    await deps.chatLogs.complete(logId, done);
    return;
  } catch (e) {
    console.error("[chat] 답 기록 실패, 다시 시도", message(e));
  }
  await new Promise((r) => setTimeout(r, CHAT_COMPLETE_RETRY_MS));
  try {
    await deps.chatLogs.complete(logId, done);
  } catch (e) {
    console.error("[chat] 답 기록 재시도 실패", message(e));
  }
}

async function removeLog(deps: KnowledgeDeps, logId: string): Promise<void> {
  try {
    await deps.chatLogs.remove(logId);
  } catch (e) {
    console.error("[chat] 빈 기록 삭제 실패", message(e));
  }
}

/**
 * 모델 전 단계: 기록을 답 없이 먼저 남기고(insertPending) 사용량 1회를 남긴다(consume = 한도 차감).
 * 기록을 못 남기면(삭제된 문항·없는 과목의 FK 등) 차감도 모델 호출도 하지 않는다. consume 이 실패·거절하면 기록을 지운다.
 * 성공하면 원장이 돌려준 사용 횟수로 만든 한도를 함께 돌려준다
 */
async function openLogAndCharge(deps: KnowledgeDeps, p: PreparedChat): Promise<Result<{ logId: string; quota: AiQuota }>> {
  let logId: string;
  try {
    logId = await deps.chatLogs.insertPending({ userId: p.user.id, subjectId: p.subjectId, questionId: p.questionId, question: p.question });
  } catch (e) {
    console.error("[chat] 기록 생성 실패", message(e));
    return err(CHAT_LOG_FAILED_MESSAGE);
  }
  let failure = CHAT_LOG_FAILED_MESSAGE;
  try {
    const charge = await deps.aiUsage.consume(quotaLimit(p.user));
    if (charge) return ok({ logId, quota: quotaAfterCharge(p.quota, charge) });
    // 준비 때 검사는 통과했지만 동시 요청이 먼저 한도를 채웠다
    failure = await limitReachedMessage(deps, p);
  } catch (e) {
    console.error("[chat] 사용량 기록 실패", message(e));
  }
  await removeLog(deps, logId);
  return err(failure);
}

/**
 * K5. 챗봇 (스트림을 못 쓸 때의 대체 경로). grounded 과목은 질문(과 문항 맥락)으로 자료를 검색한 뒤 찾은 조각만 근거로 답하고 출처를 돌려준다.
 * open 과목은 AI 의 일반 지식으로 답한다. 한도를 넘으면 거부. 로그인 필요.
 * 순서는 스트림과 같다: 기록 선삽입 → 사용량 1회 → 모델 → 답 채우기. 환불 없음: 모델이 실패해도 차감은 그대로 (D-035).
 * 모델이 실패하면 빈 기록은 지우고 오류만 돌려준다(Result 에 한도를 실을 수 없어 화면이 다시 읽는다)
 */
export async function chat(deps: KnowledgeDeps, input: ChatInput): Promise<Result<ChatReply>> {
  const p = await prepareChat(deps, input);
  if (!p.ok) return p;
  const opened = await openLogAndCharge(deps, p.data);
  if (!opened.ok) return opened;
  const { logId, quota } = opened.data;
  let answer: string;
  try {
    const raw = await p.data.model.complete(p.data.modelInput);
    answer = plainText(raw) || "답을 만들지 못했습니다.";
  } catch (e) {
    await removeLog(deps, logId);
    return err(`AI 호출 실패: ${message(e)}`);
  }
  await completeLog(deps, logId, { answer, sources: logSources(p.data) });
  return ok({ answer, sources: p.data.sources, mode: p.data.mode, quota });
}

/**
 * K5. 챗봇 스트리밍. chat 과 같은 규칙으로 delta 를 내고 done 으로 끝난다. 실패는 error 한 줄.
 * 모델을 부르기 전에 기록을 답 없이 먼저 남기고(insertPending) 사용량 1회를 남긴다(aiUsage.consume = 한도 차감).
 * 둘 중 하나라도 못 남기면 모델을 부르지 않는다. 사용량은 어떤 경우에도 되돌리지 않는다(환불 없음, D-035).
 * 끝날 때 정확히 한 번 마무리한다: 정상 완료면 답을 채우고, 모델이 도중에 실패하거나 마감(deadlineMs)을 넘기거나
 * 호출자가 return() 으로 닫거나 signal 이 와도 받은 부분 답으로 채운다. 모델 쪽 실패로 받은 글자가 없으면 그 기록만 지운다(사용량은 남는다).
 * return() 은 모델 호출을 곧바로 끊고(다음 조각을 기다리지 않음), 돌려준 약속은 기록이 끝난 뒤에 풀린다
 */
export function chatStream(deps: KnowledgeDeps, input: ChatInput, opts: ChatStreamOptions = {}): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const ctrl = new AbortController();
  const abort = (why: "closed" | "deadline") => {
    if (!ctrl.signal.aborted) ctrl.abort(why);
  };
  const g = run(deps, input, opts, ctrl, abort);
  const origReturn = g.return.bind(g);
  g.return = (value) => {
    abort("closed");
    return origReturn(value);
  };
  return g;
}

async function* run(deps: KnowledgeDeps, input: ChatInput, opts: ChatStreamOptions, ctrl: AbortController, abort: (why: "closed" | "deadline") => void): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const onExternal = () => abort("closed");
  opts.signal?.addEventListener("abort", onExternal, { once: true });
  if (opts.signal?.aborted) abort("closed");
  const timer = setTimeout(() => abort("deadline"), opts.deadlineMs ?? CHAT_STREAM_DEADLINE_MS);
  // 끊기면 모델의 다음 조각을 기다리지 않고 바로 빠져나오게 경주시킨다
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(new Error(String(ctrl.signal.reason)));
    if (ctrl.signal.aborted) fail();
    else ctrl.signal.addEventListener("abort", fail, { once: true });
  });
  aborted.catch(() => undefined);

  let prep: PreparedChat | null = null;
  let logId: string | null = null;
  /** 사용량을 남긴 뒤의 한도 (원장 기준) */
  let quota: AiQuota | null = null;
  let raw = "";
  let settled = false;
  /**
   * 먼저 남긴 기록을 마무리한다 (정확히 한 번). 정상 완료거나 받은 글자가 있으면 답을 채우고,
   * 모델 쪽 실패로 글자 하나 못 받았으면 기록을 지운다. 한도는 사용량(ai_usage)으로 세므로 어느 경우든 차감은 유지된다
   */
  const settle = async (normal: boolean): Promise<ChatReply | null> => {
    if (settled || !prep || !logId || !quota) return null;
    settled = true;
    let answer = "";
    try {
      answer = plainText(raw);
    } catch {
      answer = raw.trim();
    }
    if (!normal && !answer) {
      // 사용자가 첫 글자 전에 닫은 경우는 차감을 유지한다 (캡틴 결정 2026-12-05: 반복해서 끊어 무료로 쓰는 것 방지).
      // 모델 쪽 실패(예외·마감)는 빈 기록만 지운다. 사용량(ai_usage)은 남으므로 차감은 유지된다 (D-035 환불 없음)
      if (ctrl.signal.reason === "closed") {
        answer = CHAT_CLOSED_EARLY_ANSWER;
      } else {
        await removeLog(deps, logId);
        return null;
      }
    }
    answer ||= "답을 만들지 못했습니다.";
    await completeLog(deps, logId, { answer, sources: logSources(prep) });
    return { answer, sources: prep.sources, mode: prep.mode, quota };
  };
  const abortMessage = (fallback: string) => {
    const why = ctrl.signal.reason;
    return why === "deadline" ? CHAT_DEADLINE_MESSAGE : why === "closed" ? CHAT_CANCELLED_MESSAGE : fallback;
  };
  try {
    // 준비(한도·검색·질의 임베딩)도 끊김·마감과 경주시킨다. 늦게 끝난 준비 결과는 버리고, 모델은 부르지 않는다(기록 없음)
    let p: Result<PreparedChat>;
    try {
      p = await Promise.race([prepareChat(deps, input), aborted]);
    } catch {
      yield { type: "error", message: abortMessage(CHAT_CANCELLED_MESSAGE) };
      return;
    }
    if (!p.ok) {
      yield { type: "error", message: p.error };
      return;
    }
    // 글자를 내보내기 전에 기록과 사용량(= 한도 차감)부터 남긴다. 못 남기면(없는 과목의 FK·RLS 등) 모델을 부르지 않는다
    const opened = await openLogAndCharge(deps, p.data);
    if (!opened.ok) {
      yield { type: "error", message: opened.error };
      return;
    }
    logId = opened.data.logId;
    quota = opened.data.quota;
    prep = p.data;
    const modelInput = { ...prep.modelInput, signal: ctrl.signal };
    try {
      if (ctrl.signal.aborted) await aborted;
      if (prep.model.stream) {
        const it = prep.model.stream(modelInput)[Symbol.asyncIterator]();
        try {
          for (;;) {
            const r = await Promise.race([it.next(), aborted]);
            if (r.done) break;
            if (!r.value) continue;
            raw += r.value;
            yield { type: "delta", text: r.value };
          }
        } finally {
          // 모델 반복자를 닫는다(SDK 는 HTTP 를 끊는다). 멈춘 모델을 기다리지는 않는다
          void Promise.resolve(it.return?.()).catch(() => undefined);
        }
      } else {
        raw = await Promise.race([prep.model.complete(modelInput), aborted]);
        if (raw) yield { type: "delta", text: raw };
      }
    } catch (e) {
      await settle(false);
      // 사용량은 이미 남았으므로 기록을 지웠더라도 줄어든 횟수를 알린다
      yield { type: "error", message: abortMessage(`AI 호출 실패: ${message(e)}`), quota };
      return;
    }
    const reply = await settle(true);
    if (reply) yield { type: "done", ...reply };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onExternal);
    // 호출자가 delta 를 받던 중에 닫은 경우: 받은 만큼 채우거나, 없으면 지운다
    await settle(false);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** /api/chat 요청 본문 검사. 모르는 키는 버린다 */
export function parseChatRequest(body: unknown): Result<ChatRequest> {
  const bad = (why: string) => err(`잘못된 요청입니다 (${why}).`);
  if (!isObj(body)) return bad("본문");
  const { subjectId, questionId, lessonId, revealAnswer, choiceOrder, messages } = body;
  if (typeof subjectId !== "string" || !subjectId) return bad("subjectId");
  if (questionId !== undefined && questionId !== null && typeof questionId !== "string") return bad("questionId");
  if (lessonId !== undefined && lessonId !== null && (typeof lessonId !== "string" || (lessonId !== "" && !isUuid(lessonId)))) return bad("lessonId");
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
    ...(lessonId ? { lessonId } : {}),
    ...(revealAnswer !== undefined ? { revealAnswer } : {}),
    ...(choiceOrder !== undefined ? { choiceOrder: choiceOrder as number[] } : {}),
  });
}
