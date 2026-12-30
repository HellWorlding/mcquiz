"use client";
import { useRef } from "react";
import { useT } from "@/shared/i18n/client";
import { useDialog } from "@/shared/ui/use-dialog";
import { PendingAnnouncer, PendingLabel, usePendingDelay } from "./PendingFeedback";

type Props = {
  open: boolean;
  /** 안 푼 문항의 시험지 번호(1부터, 오름차순 — ME9). 비면 "제출하시겠습니까?" 만 */
  unanswered: readonly number[];
  submitting: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 답안 제출 확인. 두 가지: 안 푼 문항이 있을 때(번호 목록 + 오답 처리 안내) / 없을 때(제목만) */
export function ExamSubmitModal({ open, unanswered, submitting, error, onConfirm, onCancel }: Props) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const close = () => !submitting && onCancel();
  useDialog(open, close, boxRef, cancelRef);
  /** 누른 확인 버튼에도 같은 1초 규칙: 1초 넘으면 회전 표시 + "처리 중…" */
  const phase = usePendingDelay(submitting);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={close}>
      <div
        ref={boxRef}
        tabIndex={-1}
        className="card max-h-[85dvh] w-full max-w-md overflow-y-auto outline-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="exam-submit-title"
        aria-describedby={unanswered.length > 0 ? "exam-submit-desc" : undefined}
        onClick={(e) => e.stopPropagation()}>
        {unanswered.length > 0 ? (
          <>
            <h2 id="exam-submit-title" className="break-words text-lg font-bold tabular-nums">
              {t("exam.submit.unanswered", { list: unanswered.join(", ") })}
            </h2>
            <p id="exam-submit-desc" className="mt-2 break-words text-sm">
              <span className="text-muted">{t("exam.submit.unanswered_graded_wrong")}</span> {t("exam.submit.title")}
            </p>
          </>
        ) : (
          <h2 id="exam-submit-title" className="text-lg font-bold">
            {t("exam.submit.title")}
          </h2>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-bad">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancelRef} type="button" className="btn-secondary" disabled={submitting} onClick={close}>
            {t("exam.submit.cancel")}
          </button>
          <button type="button" className="btn-primary" disabled={submitting} onClick={onConfirm}>
            <PendingLabel phase={phase}>{t("exam.submit.confirm")}</PendingLabel>
          </button>
          <PendingAnnouncer phase={phase} />
        </div>
      </div>
    </div>
  );
}
