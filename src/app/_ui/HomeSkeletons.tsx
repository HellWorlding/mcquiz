import { DelayedShell } from "./DelayedShell";

/** 첫 화면 모드 칸 귀퉁이 자리표시: 활성·"준비 중" 이 오기 전. 늦을 때만 보인다(DelayedShell) */
export function ModeBadgeSkeleton() {
  return (
    <DelayedShell className="block">
      <span className="skeleton block h-5 w-14 rounded-full" />
    </DelayedShell>
  );
}

/** 첫 화면 이어서 줄 자리표시 (제목은 글자로, 줄 둘은 반짝이는 막대). 늦을 때만 보인다(DelayedShell) */
export function ContinueSkeleton({ label, title }: { label: string; title: string }) {
  return (
    <DelayedShell label={label} className="flex flex-col gap-2">
      <div className="text-sm font-semibold text-muted">{title}</div>
      <div className="card flex items-center py-3">
        <span className="skeleton block h-5 w-2/3 rounded" />
      </div>
      <div className="card flex items-center py-3">
        <span className="skeleton block h-5 w-1/2 rounded" />
      </div>
    </DelayedShell>
  );
}
