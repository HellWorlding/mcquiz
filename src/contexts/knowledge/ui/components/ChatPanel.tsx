"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/shared/i18n/client";
import { Markdown, type TextFormat } from "@/shared/ui/Markdown";
import type { AiMode } from "../../domain/ai-mode";
import { CHAT_HISTORY_TURNS, type ChatMessage } from "../../domain/chat";
import { isQuotaExceededMessage, type AiQuota } from "../../domain/quota";
import type { ChatReply, ChatRequest } from "../../application/chat";
import { chatAction, openChatAction } from "../actions";
import { classifyChatResponse, isLatestRequest, nextRequestSeq, readChatStream, type ChatOpen } from "../chat-stream";
import { quotaNotice } from "../quota-notice";

/** 화면에 쌓이는 한 턴. saved = 예전에 나눈 대화(DB 에서 불러옴) */
export type Turn = ChatMessage & { sources?: ChatReply["sources"]; saved?: boolean };

/** 채팅에 기본으로 깔아 두는 문항 (문제 + 선지 + 해설). 꼬리 질문은 이 맥락 위에서 이어진다 */
export type ChatQuestion = {
  prompt: string;
  explanation: string | null;
  choices: { ord: number; text: string; correct: boolean }[];
  /** 문항 본문 형식. 질문문·선지·해설만 이 형식으로 그린다 (AI 답은 늘 plain) */
  format: TextFormat;
};

/** fetch 가 실패하면 fallback → chatAction 으로 한 번에 받는다. 응답 판정은 classifyChatResponse */
async function openStream(body: ChatRequest, signal: AbortSignal): Promise<ChatOpen> {
  try {
    const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    return await classifyChatResponse(res);
  } catch (e) {
    if (signal.aborted) throw e;
    return { kind: "fallback" };
  }
}

const FOLLOWUPS_AFTER = ["chat.q_why", "chat.q_others", "chat.q_similar", "chat.q_examples", "chat.q_mistakes"] as const;
const FOLLOWUPS_BEFORE = ["chat.q_hint", "chat.q_concept", "chat.q_similar"] as const;

export type ChatThreadProps = {
  subjectId: string;
  subjectName: string;
  questionId: string | null;
  /** 레슨 문답(dialogue) 모드의 레슨. 주면 questionId·question 은 null */
  lessonId?: string | null;
  question: ChatQuestion | null;
  aiEnabled: boolean;
  initialQuota: AiQuota;
  mode: AiMode;
  /** false 면 아직 답을 고르기 전: 정답 표시를 숨기고 AI 도 힌트로만 돕는다 */
  revealed?: boolean;
  /** 이 문항으로 전에 나눈 대화 */
  initialTurns?: Turn[];
  /** 모달 안에 들어갈 때 (제목·설명 생략) */
  embedded?: boolean;
  /** 화면에 보인 선지 순서 (원본 ord 배열). AI 가 같은 번호로 말하게 한다 */
  choiceOrder?: number[];
};

/** 채팅 본체: 문항 맥락 카드 + 대화 + 꼬리 질문 + 입력창 */
export function ChatThread({ subjectId, subjectName, questionId, lessonId = null, question, aiEnabled, initialQuota, mode, revealed = true, initialTurns = [], embedded = false, choiceOrder }: ChatThreadProps) {
  const t = useT();
  const [quota, setQuota] = useState<AiQuota>(initialQuota);
  const [turns, setTurns] = useState<Turn[]>(initialTurns);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  // 스트림이 도는 동안 입력을 잠근다 (useTransition 은 await 사이 setState 를 묶어 글자가 한꺼번에 나타난다)
  const [pending, setPending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  /** 요청 순번: 남은 횟수는 최신 요청(과 그 재조회)의 결과만 반영한다 */
  const seqRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const lastRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // 입력칸: 내용에 맞춰 늘어나되 6줄까지만. 비우면 한 줄로 돌아온다
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    const pad = el.offsetHeight - el.clientHeight + 16;
    const max = line * 6 + pad;
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? "auto" : "hidden";
  }, [input]);
  const firstRun = useRef(true);

  // 문항이 바뀌거나 화면을 떠나면 받던 답을 끊는다 (서버는 받은 데까지 기록)
  useEffect(() => () => abortRef.current?.abort(), [questionId, lessonId]);

  // 턴이 늘거나 줄 때만: 답 턴이 생기면 그 첫 줄이 보이게, 아니면 맨 아래(오류)로.
  // 글자가 이어 붙는 동안에는 따라 내리지 않는다 (읽는 위치를 빼앗지 않게)
  const lastRole = turns[turns.length - 1]?.role;
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (!lastRole) return;
    const id = requestAnimationFrame(() => {
      if (lastRole === "assistant") lastRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      else endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [turns.length, lastRole]);

  // 오류 문구가 입력줄 뒤에 가려지지 않게 맨 아래로
  useEffect(() => {
    if (!error) return;
    const id = requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
    return () => cancelAnimationFrame(id);
  }, [error]);

  // 입력은 답을 받는 동안에도 된다(보내기만 막는다). 입력칸을 비활성화하면 브라우저가 커서를 빼서 매번 다시 눌러야 했다 (2026-12-27 결정)
  const canType = aiEnabled && quota.remaining > 0;
  const canAsk = canType && !pending;

  // 마우스·트랙패드가 있는 화면은 열자마자 입력칸에 커서를 둔다(폰은 키보드가 튀어나오므로 두지 않는다)
  useEffect(() => {
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    areaRef.current?.focus({ preventScroll: true });
  }, []);

  // 답이 끝났을 때 커서가 어디에도 없거나(버튼을 눌렀던 경우) 이 대화 안의 버튼에 있으면 입력칸으로 돌려놓는다
  const wasPending = useRef(false);
  useEffect(() => {
    const ended = wasPending.current && !pending;
    wasPending.current = pending;
    if (!ended || !window.matchMedia?.("(pointer: fine)").matches) return;
    const area = areaRef.current;
    const active = document.activeElement;
    const box = area?.closest("section");
    if (area && (!active || active === document.body || (active instanceof HTMLButtonElement && box?.contains(active)))) area.focus({ preventScroll: true });
  }, [pending]);

  const send = (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || !canAsk || abortRef.current) return; // 같은 틱에 두 번 눌러도 한 번만
    const next: Turn[] = [...turns, { role: "user", content: text }];
    // 답 턴을 빈 내용으로 먼저 깔고, 글자가 오면 마지막 턴만 바꿔 끼운다
    setTurns([...next, { role: "assistant", content: "" }]);
    setInput("");
    setError(null);
    setPending(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const seq = nextRequestSeq(seqRef);
    const applyQuota = (q: AiQuota) => {
      if (isLatestRequest(seqRef, seq)) setQuota(q);
    };
    // 응답에 한도가 없는데 서버가 1회를 차감했을 수 있을 때(환불 없음) 남은 횟수를 다시 읽는다. 실패는 무시
    const refetchQuota = () => void openChatAction(subjectId, null).then((c) => { if (c.ok) applyQuota(c.data.quota); }, () => undefined);
    // 마지막 턴이 답 턴일 때만 고친다 (사용자 질문 턴에 글자가 붙지 않게)
    const patchLast = (f: (t: Turn) => Turn) => setTurns((ts) => (ts[ts.length - 1]?.role === "assistant" ? [...ts.slice(0, -1), f(ts[ts.length - 1])] : ts));
    const dropEmptyLast = () => setTurns((ts) => (ts[ts.length - 1]?.role === "assistant" && !ts[ts.length - 1].content ? ts.slice(0, -1) : ts));
    // delta 는 한 프레임에 한 번만 반영한다 (조각마다 전체를 다시 그리지 않게)
    let queued = "";
    let frame = 0;
    let received = 0;
    const flush = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!queued) return;
      const text = queued;
      queued = "";
      patchLast((x) => ({ ...x, content: x.content + text }));
    };
    const onDelta = (text: string) => {
      received += text.length;
      queued += text;
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const body: ChatRequest = { subjectId, questionId, ...(lessonId ? { lessonId } : {}), revealAnswer: revealed, choiceOrder, messages: next.slice(-CHAT_HISTORY_TURNS).map(({ role, content }) => ({ role, content })) }; // 서버가 쓰는 최근 턴만 보낸다 (본문 상한 안)
    void (async () => {
      try {
        const opened = await openStream(body, ctrl.signal);
        if (opened.kind === "refused") {
          // 서버가 분명히 거절했으면 같은 요청을 대체 경로로 다시 보내지 않는다
          dropEmptyLast();
          setError(opened.message || t("chat.stream_empty"));
          return;
        }
        if (opened.kind === "fallback") {
          // 대체 경로: 스트림을 못 열면 서버 액션으로 한 번에 받는다
          const r = await chatAction(body);
          if (ctrl.signal.aborted) return;
          if (r.ok) {
            patchLast(() => ({ role: "assistant", content: r.data.answer, sources: r.data.sources }));
            applyQuota(r.data.quota);
          } else {
            dropEmptyLast();
            setError(r.error);
            // 모델이 실패해도 서버는 1회를 차감했을 수 있다(환불 없음)
            refetchQuota();
          }
          return;
        }
        const end = await readChatStream(opened.reader, onDelta);
        flush();
        if (end.kind === "done") {
          // 원문 조각 대신 서버가 다듬은 최종 답으로 바꾼다
          patchLast(() => ({ role: "assistant", content: end.event.answer, sources: end.event.sources }));
          applyQuota(end.event.quota);
        } else if (end.kind === "error") {
          // quota 가 없는 error(차감 응답 유실 등)는 다시 읽는다
          if (end.quota) applyQuota(end.quota);
          else refetchQuota();
          dropEmptyLast();
          setError(end.message || t("chat.stream_empty"));
        } else throw new Error("cut");
      } catch {
        // 중단(문항 바뀜·떠남)이면 조용히, 받다가 끊겼으면 받은 데까지 두고 알린다
        flush();
        dropEmptyLast();
        if (!ctrl.signal.aborted) {
          setError(t(received > 0 ? "chat.stream_cut" : "chat.stream_empty"));
          // done 도 error 도 못 받고 끊김: 서버는 차감했을 수 있다
          refetchQuota();
        }
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
        setPending(false);
      }
    })();
  };

  const followups = question ? (revealed ? FOLLOWUPS_AFTER : FOLLOWUPS_BEFORE) : [];
  // 남은 횟수가 0 이면 남은 횟수 줄 대신 언제 다시 되는지 알리는 노란 안내. AI 가 꺼진 화면은 꺼짐 안내만.
  // (한도 초과는 HTTP 429 가 아니라 스트림 error 이벤트·서버 액션 err 로 오고, 화면은 quota 로 안다)
  const spent = aiEnabled ? quotaNotice(quota) : null;
  // 노란 안내가 보이면 같은 사실을 말하는 서버의 한도 초과 문장은 다시 그리지 않는다
  const shownError = error && !(spent && isQuotaExceededMessage(error)) ? error : null;
  const hasHistory = turns.some((x) => x.saved);

  return (
    <section className="flex flex-col gap-3">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold">{t("chat.title")}</h1>
          <p className="text-sm text-muted">{t(mode === "grounded" ? "chat.desc" : "chat.desc_open", { subject: subjectName })}</p>
        </div>
      )}
      {spent ? (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="mt-0.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          <p className="min-w-0 break-words">{spent}</p>
        </div>
      ) : (
        <p className={`text-xs ${quota.remaining === 0 ? "text-bad" : "text-muted"}`}>
          {t("chat.quota", { remaining: quota.remaining, limit: quota.limit, hours: quota.windowHours })}
        </p>
      )}
      {question && (
        <div className="card text-sm">
          <div className="mb-1 text-xs font-semibold text-muted">{t("chat.context")}</div>
          <Markdown text={question.prompt} format={question.format} className="font-semibold" />
          <ol className="mt-2 flex flex-col gap-1">
            {question.choices.map((c) => (
              <li key={c.ord} className={`flex gap-2 rounded-lg px-2 py-1 ${revealed && c.correct ? "bg-ok-soft text-ok" : ""}`}>
                <span className="shrink-0 tabular-nums">{c.ord})</span>
                <Markdown text={c.text} format={question.format} inline className="min-w-0" />
                {revealed && c.correct && <span className="ml-auto shrink-0 text-xs font-semibold">✓ {t("chat.correct_mark")}</span>}
              </li>
            ))}
          </ol>
          {revealed && question.explanation && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-muted">{t("common.explanation")}</summary>
              <Markdown text={question.explanation} format={question.format} className="mt-1 text-muted" />
            </details>
          )}
          {!revealed && <p className="mt-2 text-xs text-warn">{t("chat.hint_mode")}</p>}
        </div>
      )}
      {!aiEnabled && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{t("chat.disabled")}</p>}

      <div className="flex flex-col gap-3">
        {hasHistory && <div className="text-center text-xs text-muted">{t("chat.history")}</div>}
        {lessonId && turns.length === 0 && (
          <div className="card flex flex-col items-start gap-2 text-sm">
            <p className="text-muted">{t("chat.dialogue_intro")}</p>
            <button type="button" className="btn-primary btn-sm" disabled={!canAsk} onClick={() => send(t("chat.dialogue_start_message"))}>
              {t("chat.dialogue_start")}
            </button>
          </div>
        )}
        {turns.map((turn, i) => {
          const streaming = pending && i === turns.length - 1 && turn.role === "assistant";
          return (
            <div
              key={i}
              ref={i === turns.length - 1 ? lastRef : undefined}
              className={`max-w-[92%] scroll-mt-2 rounded-2xl px-4 py-3 ${turn.role === "user" ? "self-end bg-accent text-white" : "self-start bg-card border border-border"} ${turn.saved ? "opacity-80" : ""}`}
            >
              {/* 내 질문도 AI 답도 글자 그대로: 서버가 plainText 로 마크다운을 걷어 낸 답이라 다시 해석하면 들여쓰기가 사라진다 */}
              {streaming && !turn.content ? (
                <span className="text-muted">{t(mode === "grounded" ? "chat.thinking" : "chat.thinking_open")}</span>
              ) : (
                <Markdown text={streaming ? `${turn.content}▍` : turn.content} format="plain" className="leading-relaxed" />
              )}
              {turn.sources && turn.sources.length > 0 && (
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-muted">{t("chat.sources", { n: turn.sources.length })}</summary>
                  <ul className="mt-1 flex flex-col gap-1">
                    {turn.sources.map((s, j) => (
                      <li key={j} className="rounded-lg bg-background p-2">
                        <Link
                          href={s.kind === "book" && s.page ? `/sources/pdf?subject=${subjectId}&page=${s.page}` : `/sources/${s.sourceId}?chunk=${s.chunkId}${s.page ? `&page=${s.page}` : ""}`}
                          target="_blank"
                          rel="noopener"
                          className="badge mr-1 bg-accent-soft text-accent hover:underline"
                          title={t("source.open")}
                        >
                          [{j + 1}] {s.label} ↗
                        </Link>
                        <span className="text-muted">{s.snippet}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          );
        })}
        {shownError && <p className="text-sm text-bad">{shownError}</p>}
        <div ref={endRef} />
      </div>

      <div className="sticky bottom-0 flex flex-col gap-2 bg-background py-2">
        {followups.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            <span className="shrink-0 self-center text-xs text-muted">{t("chat.followups")}</span>
            {followups.map((k) => (
              <button key={k} type="button" className="btn-secondary btn-sm shrink-0 whitespace-nowrap" disabled={!canAsk} onClick={() => send(t(k))}>
                {t(k)}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            ref={areaRef}
            rows={1}
            className="input resize-none leading-relaxed"
            placeholder={lessonId ? t("chat.dialogue_placeholder") : questionId ? t("chat.placeholder_q") : t(mode === "grounded" ? "chat.placeholder" : "chat.placeholder_open")}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter 는 보내기, Shift+Enter 는 줄바꿈 (한글 조합 중에는 무시)
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            disabled={!canType}
            aria-busy={pending}
          />
          <button className="btn-primary shrink-0" type="submit" disabled={!canAsk || !input.trim()}>
            {t("chat.send")}
          </button>
        </form>
      </div>
    </section>
  );
}

/** /chat 페이지용 (제목·설명 포함) */
export function ChatPanel(props: ChatThreadProps) {
  return <ChatThread {...props} />;
}
