import { DelayedShell } from "@/app/_ui/DelayedShell";

/** 모드 칸 귀퉁이 자리표시: 활성·"준비 중" 이 오기 전. 0.3초 안에 오면 보이지 않는다 */
export function ModeBadgeSkeleton() {
  return (
    <DelayedShell className="block">
      <span className="skeleton block h-5 w-14 rounded-full" />
    </DelayedShell>
  );
}

/** 이어서 줄 자리표시 (제목은 글자로, 줄 둘은 반짝이는 막대). 0.3초 안에 오면 보이지 않는다 */
export function ContinueSkeleton({ label, title }: { label: string; title: string }) {
  return (
    <DelayedShell label={label} className="flex flex-col gap-2">
      <ContinueSkeletonBody title={title} />
    </DelayedShell>
  );
}

/** 이어서 줄 자리표시의 몸통 (첫 화면 loading 은 바깥 틀 하나로 감싼다) */
export function ContinueSkeletonBody({ title }: { title: string }) {
  return (
    <>
      <div className="text-sm font-semibold text-muted">{title}</div>
      <div className="card flex items-center py-3">
        <span className="skeleton block h-5 w-2/3 rounded" />
      </div>
      <div className="card flex items-center py-3">
        <span className="skeleton block h-5 w-1/2 rounded" />
      </div>
    </>
  );
}
