"use client";
import { useEffect, useState, useTransition } from "react";
import { useT } from "@/shared/i18n/client";
import type { TextFormat } from "@/shared/ui/Markdown";
import type { ChatContext } from "../../application/chat";
import { openChatAction } from "../actions";
import { ChatThread, type ChatQuestion } from "./ChatPanel";

/** 채팅에 깔 문항 (Catalog 의 Question 과 구조가 같다: 선지 해설은 쓰지 않는다) */
export type ChatDockQuestion = { id: string; prompt: string; explanation: string | null; correctChoice: number | null; choices: { ord: number; text: string }[]; format: TextFormat };

/** 화면에 보인 순서(displayOrder)대로 1번부터 다시 번호를 매긴다. 없으면 원본 순서 */
function toChatQuestion(q: ChatDockQuestion, displayOrder?: number[]): ChatQuestion {
  const byOrd = new Map(q.choices.map((c) => [c.ord, c]));
  const ordered = displayOrder && displayOrder.length === q.choices.length && displayOrder.every((o) => byOrd.has(o))
    ? displayOrder.map((o) => byOrd.get(o) as (typeof q.choices)[number])
    : [...q.choices].sort((a, b) => a.ord - b.ord);
  return {
    prompt: q.prompt,
    explanation: q.explanation,
    format: q.format,
    choices: ordered.map((c, i) => ({ ord: i + 1, text: c.text, correct: c.ord === q.correctChoice })),
  };
}

/**
 * 우하단 둥근 AI 버튼 + 채팅 모달. 문항이 바뀌면 부모가 key 를 바꿔서 대화를 새로 시작한다.
 * 열 때 한 번만 서버에서 남은 횟수·모드·이 문항의 예전 대화를 불러온다.
 */
export function ChatDock({
  subjectId,
  subjectName,
  question,
  revealed,
  open,
  onOpenChange,
  displayOrder,
}: {
  subjectId: string;
  subjectName: string;
  question: ChatDockQuestion | null;
  revealed: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 화면에 섞여 보인 선지의 원본 ord 순서 */
  displayOrder?: number[];
}) {
  const t = useT();
  const [ctx, setCtx] = useState<ChatContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const qid = question?.id ?? null;

  // 열 때마다 다시 읽는다: 닫았다 열면 남은 횟수·방금 나눈 대화가 서버 값으로 맞춰진다 (전에는 첫 1회만 읽어 옛 값이 남았다)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    // 옛 ctx 로 ChatThread 가 먼저 마운트되면 initialQuota·initialTurns 가 useState 초기값이라 새 값이 반영되지 않는다 → 비우고 새 조회 뒤 마운트
    setCtx(null);
    setError(null);
    startTransition(async () => {
      const r = await openChatAction(subjectId, qid);
      if (!alive) return;
      if (r.ok) setCtx(r.data);
      else setError(r.error);
    });
    return () => { alive = false; };
  }, [open, subjectId, qid]);

  // ESC 로 닫기
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          aria-label={t("chat.fab")}
          title={t("chat.fab")}
          className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-sm font-bold text-white shadow-lg transition hover:scale-105 active:scale-95"
        >
          AI
        </button>
      )}
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30 sm:hidden" onClick={() => onOpenChange(false)} />
          <div
            role="dialog"
            aria-label={t("chat.fab")}
            className="fixed inset-x-0 bottom-0 z-50 flex h-[88dvh] flex-col rounded-t-2xl border border-border bg-background shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:h-[min(720px,85dvh)] sm:w-[460px] sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2">
              <div className="min-w-0">
                <div className="font-bold">{t("chat.fab")}</div>
                <div className="truncate text-xs text-muted">{subjectName}</div>
              </div>
              <button type="button" className="btn-ghost btn-sm" onClick={() => onOpenChange(false)} aria-label={t("common.close")}>
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-2 pt-3">
              {pending && !ctx && <p className="text-sm text-muted">{t("common.loading")}</p>}
              {error && <p className="text-sm text-bad">{error}</p>}
              {ctx && (
                <ChatThread
                  embedded
                  subjectId={subjectId}
                  subjectName={subjectName}
                  questionId={qid}
                  question={question ? toChatQuestion(question, displayOrder) : null}
                  choiceOrder={displayOrder}
                  aiEnabled={ctx.aiEnabled}
                  initialQuota={ctx.quota}
                  mode={ctx.mode}
                  revealed={revealed}
                  initialTurns={ctx.history.map((m) => ({ ...m, saved: true }))}
                />
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
