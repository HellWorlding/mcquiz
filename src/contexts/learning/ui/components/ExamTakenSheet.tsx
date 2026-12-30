"use client";
import Link from "next/link";
import { useRef } from "react";
import { useDialog } from "@/shared/ui/use-dialog";

type Props = {
  open: boolean;
  resultHref: string;
  listHref: string;
  /** 시트를 닫는 길(Esc). 닫으면 응시를 이어 갈 수 없으므로 목록으로 보낸다 */
  onLeave: () => void;
};

/**
 * 409 이미 제출된 모의고사 (2026-12-29 시안 "시간 초과·업무 오류" 셋째 폰).
 * 응시 중에 이 응시가 이미 제출된 것을 알았을 때(다른 탭·기기, 응답을 못 받은 내 제출 등 — 원인은 단정하지 않는다) 응시 화면 위에 아래 시트로 알린다.
 * 두 번 채점하지 않고 처음 결과로 보낸다. 시간 초과로 확정된 응시는 이 시트 없이 결과 화면으로 간다(ExamRunner).
 * 첫 포커스는 "결과 보기"(다른 두 모달처럼 버튼), 제목은 aria-labelledby 로 읽힌다. Tab 은 시트 안에서만 돈다(useDialog),
 * Esc 는 "모의고사 목록으로". 바탕을 눌러도 닫지 않는다(고를 길이 둘뿐).
 */
export function ExamTakenSheet({ open, resultHref, listHref, onLeave }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLAnchorElement>(null);
  useDialog(open, onLeave, boxRef, primaryRef);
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
        <h2 id="exam-taken-title" className="break-words text-2xl font-bold">
          이미 제출된 시험이에요
        </h2>
        <p id="exam-taken-desc" className="mb-1.5 break-words text-[15px] leading-relaxed text-muted">
          이 응시는 이미 제출되어 채점이 끝났어요. 결과에서 확인할 수 있어요.
        </p>
        <Link ref={primaryRef} href={resultHref} replace className="btn-primary min-h-12 font-bold">
          결과 보기
        </Link>
        <Link href={listHref} replace className="btn-secondary min-h-12">
          모의고사 목록으로
        </Link>
      </div>
    </div>
  );
}
