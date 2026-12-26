import { getT } from "@/shared/i18n/server";
import { DelayedShell } from "./DelayedShell";

/**
 * 내용을 모르는 화면의 기본 틀 (loading.tsx 들이 같이 쓴다). 0.3초 안에 내용이 오면 보이지 않는다(DelayedShell).
 * title 을 주면 첫 줄에 회색 막대 대신 그 글자를 쓴다(공개 과목 이름 등).
 */
export async function GenericShell({ title }: { title?: React.ReactNode } = {}) {
  const t = await getT();
  return (
    <DelayedShell label={t("common.loading")} className="flex flex-col gap-4">
      {title ?? <div className="skeleton h-8 w-40 rounded-lg" />}
      <div className="flex gap-2">
        <div className="skeleton h-8 w-20 rounded-full" />
        <div className="skeleton h-8 w-20 rounded-full" />
      </div>
      <div className="card flex flex-col gap-2">
        <div className="skeleton h-4 w-2/3 rounded" />
        <div className="skeleton h-4 w-1/2 rounded" />
      </div>
      <div className="card flex flex-col gap-2">
        <div className="skeleton h-4 w-3/4 rounded" />
        <div className="skeleton h-4 w-2/3 rounded" />
        <div className="skeleton h-4 w-1/3 rounded" />
      </div>
      {/* 화면 읽기 프로그램에는 틀의 label 로 한 번만 알린다 */}
      <p aria-hidden="true" className="text-center text-sm text-muted">
        {t("common.loading")}
      </p>
    </DelayedShell>
  );
}
