"use client";
import Link from "next/link";
import { useRef } from "react";
import { useDialog } from "./use-dialog";

type Props = {
  open: boolean;
  resultHref: string;
  listHref: string;
  /** 시트를 닫는 길(Esc). 닫으면 응시를 이어 갈 수 없으므로 목록으로 보낸다 */
  onLeave: () => void;
};

/**
 * 409 이미 제출된 모의고사 (2026-12-29 시안 "시간 초과·업무 오류" 셋째 폰).
 * 다른 탭·기기에서 먼저 제출했을 때 응시 화면 위에 아래 시트로 알린다. 두 번 채점하지 않고 처음 결과로 보낸다.
 * 포커스는 제목으로, Tab 은 시트 안에서만 돈다(useDialog), Esc 는 "모의고사 목록으로". 바탕을 눌러도 닫지 않는다(고를 길이 둘뿐).
 */
export function ExamTakenSheet({ open, resultHref, listHref, onLeave }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useDialog(open, onLeave, boxRef, titleRef);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/40">
      <div
        ref={boxRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="exam-taken-title"
        aria-describedby="exam-taken-desc"
        className="absolute inset-x-0 bottom-0 mx-auto flex max-w-md flex-col gap-3 rounded-t-3xl border-t border-border bg-card px-6 pt-7 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-lg outline-none"
      >
        <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
          <rect x="10" y="6" width="36" height="44" rx="6" fill="#dbeafe" stroke="#1e3a8a" strokeWidth="3" />
          <path d="M19 28 l7 7 l12 -14" fill="none" stroke="#2563eb" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <h2 ref={titleRef} id="exam-taken-title" tabIndex={-1} className="break-words text-2xl font-bold outline-none">
          이미 제출된 시험이에요
        </h2>
        <p id="exam-taken-desc" className="mb-1.5 break-words text-[15px] leading-relaxed text-muted">
          다른 기기나 탭에서 먼저 제출했어요. 그때 답안으로 채점해 두었어요.
        </p>
        <Link href={resultHref} replace className="btn-primary min-h-12 text-base font-bold">
          결과 보기
        </Link>
        <Link href={listHref} replace className="btn-secondary min-h-12 text-base">
          모의고사 목록으로
        </Link>
      </div>
    </div>
  );
}
