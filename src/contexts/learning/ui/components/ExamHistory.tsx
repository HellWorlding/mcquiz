import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import type { ExamSittingRow } from "../../application/ports";

const DATE = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** 과목 화면의 지난 모의고사 (최근 순). 0건이면 아무것도 그리지 않는다 */
export async function ExamHistory({ rows }: { rows: ExamSittingRow[] }) {
  if (rows.length === 0) return null;
  const t = await getT();
  return (
    <div className="card flex flex-col gap-2">
      <h2 className="font-semibold">{t("exam.history.title")}</h2>
      <ul className="flex flex-col">
        {rows.map((s) => {
          const done = s.submittedAt !== null;
          return (
            <li key={s.id} className="border-t border-border first:border-t-0">
              <Link href={done ? `/exam/${s.id}/result` : `/exam/${s.id}`} className="flex min-w-0 items-center gap-3 py-2 text-sm hover:text-accent">
                <span className="min-w-0 flex-1 break-words font-semibold">{s.title}</span>
                <span className="shrink-0 text-muted tabular-nums">{DATE.format(new Date(s.startedAt))}</span>
                {done ? (
                  <span className="shrink-0 font-semibold tabular-nums">
                    {s.correctCount ?? 0} / {s.total}
                  </span>
                ) : (
                  <span className="badge shrink-0 bg-warn-soft text-warn">{t("exam.history.in_progress")}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
