"use client";
import { useRef } from "react";
import { useT } from "@/shared/i18n/client";
import { useDialog } from "./use-dialog";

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
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={close}>
      <div ref={boxRef} className="card w-full max-w-md" role="dialog" aria-modal="true" aria-labelledby="exam-submit-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="exam-submit-title" className="text-lg font-bold">
          {t("exam.submit.title")}
        </h2>
        {unanswered.length > 0 && (
          <div className="mt-2 flex flex-col gap-1 text-sm">
            <p className="break-words tabular-nums">{t("exam.submit.unanswered", { list: unanswered.join(", ") })}</p>
            <p className="text-muted">{t("exam.submit.unanswered_graded_wrong")}</p>
          </div>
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
            {submitting ? t("auth.processing") : t("exam.submit.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
