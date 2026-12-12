import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import { trackParam, type RoadmapTrackOption } from "../../domain/roadmap";

/**
 * 로드맵 지도의 트랙 고르기: 주소의 ?track= 으로 바뀌는 링크 칩(선택은 기억하지 않는다). 잠금 없음 — 어느 트랙이든 고를 수 있다.
 * 트랙이 하나뿐이면 아무것도 그리지 않는다. 칩마다 그 트랙의 진행도(게시된 레슨 기준 수료/전체).
 */
export async function TrackPicker({ subjectId, options, trackId }: { subjectId: string; options: RoadmapTrackOption[]; trackId: string | null }) {
  if (options.length <= 1) return null;
  const t = await getT();
  return (
    <nav aria-label={t("roadmap.track_label")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {options.map((o) => {
        const active = o.trackId === trackId;
        return (
          <Link
            key={trackParam(o.trackId)}
            href={`/learn/roadmap/${subjectId}?track=${trackParam(o.trackId)}`}
            aria-current={active ? "page" : undefined}
            className={`flex min-w-24 max-w-48 shrink-0 flex-col rounded-xl border px-3 py-2 text-left ${active ? "border-accent bg-accent-soft" : "border-border bg-card hover:bg-accent-soft/40"}`}
          >
            <span className="truncate break-keep text-sm font-semibold">{o.name ?? t("roadmap.track_default")}</span>
            <span className="text-xs tabular-nums text-muted">{t("roadmap.track_progress", { done: o.done, total: o.total })}</span>
          </Link>
        );
      })}
    </nav>
  );
}
