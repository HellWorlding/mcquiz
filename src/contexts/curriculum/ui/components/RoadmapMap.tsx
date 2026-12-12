import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import { roadmapLayout, ROADMAP_WIDTH, type RoadmapStop, type RoadmapTrackOption } from "../../domain/roadmap";
import { TrackPicker } from "./TrackPicker";

/** 수료 메달(정적 SVG): 금빛 원 + 리본 + 체크 */
function Medal() {
  return (
    <svg viewBox="0 0 56 56" className="size-full" aria-hidden="true">
      <path d="M17 36 L11 54 L21 49 L27 55 L30 38 Z" className="fill-bad" />
      <path d="M39 36 L45 54 L35 49 L29 55 L26 38 Z" className="fill-accent" />
      <circle cx="28" cy="26" r="23" className="fill-warn" />
      <circle cx="28" cy="26" r="17" className="fill-warn-soft" />
      <path d="M19 26.5 L25.5 33 L37.5 19.5" fill="none" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-warn" />
    </svg>
  );
}

/**
 * 로드맵 지도 (/learn/roadmap/[id]): 지그재그 길 위에 레슨 칸이 이어진다. 잠금 없음 — 어느 칸이든 누르면 그 레슨으로 간다.
 * 수료한 칸은 메달, 아닌 칸은 번호. 단원이 바뀌는 첫 칸에는 단원 이름을 위에 띄운다.
 * 받은 값은 이미 정렬·거른 것(buildRoadmap)이고 수료 여부만 id 집합으로 받는다. 본문은 읽지 않는다.
 * 트랙이 둘 이상이면 위에 트랙 고르기(?track=). 초안 칸(편집자에게만 보임)은 점선 + "초안" 표시.
 */
export async function RoadmapMap({ subjectId, subjectName, stops, completedIds, options, trackId }: { subjectId: string; subjectName: string; stops: RoadmapStop[]; completedIds: string[]; options: RoadmapTrackOption[]; trackId: string | null }) {
  const t = await getT();
  const done = new Set(completedIds);
  // 수료 n/N 은 게시된 레슨만 센다(편집자에게 보이는 초안 칸은 분모에 넣지 않는다)
  const progress = options.find((o) => o.trackId === trackId);
  const hasDraft = stops.some((s) => s.lesson.status === "draft");
  const layout = roadmapLayout(stops.length);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("learn.mode.roadmap")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {progress && progress.total > 0 && (
          <p className="flex items-center gap-2 text-sm">
            <span className="badge bg-warn-soft text-warn">{t("roadmap.completed", { done: progress.done, total: progress.total })}</span>
          </p>
        )}
        {hasDraft && <p className="text-xs text-muted">{t("roadmap.draft_hint")}</p>}
      </div>

      <TrackPicker subjectId={subjectId} options={options} trackId={trackId} />

      {stops.length === 0 ? (
        <p className="card text-center text-muted">{t("roadmap.empty")}</p>
      ) : (
        <div className="card mx-auto w-full max-w-md overflow-hidden p-0">
          <svg viewBox={`0 0 ${ROADMAP_WIDTH} ${layout.height}`} className="block h-auto w-full" role="group" aria-label={t("roadmap.map_label")}>
            <path d={layout.pathD} fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-border" />
            <path d={layout.pathD} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray="2 10" className="stroke-card" />
            {layout.nodes.map((n) => {
              const s = stops[n.index];
              const isDraft = s.lesson.status === "draft";
              const isDone = !isDraft && done.has(s.lesson.id);
              const href = `/learn/roadmap/${subjectId}/lesson/${s.lesson.id}`;
              return (
                <g key={s.lesson.id}>
                  {s.firstOfUnit && s.unitTitle && (
                    <foreignObject x={n.x - 84} y={n.y - 46} width={168} height={18}>
                      <p className="truncate text-center text-xs font-semibold text-accent">{s.unitTitle}</p>
                    </foreignObject>
                  )}
                  <foreignObject x={n.x - 28} y={n.y - 28} width={56} height={56}>
                    <Link
                      href={href}
                      aria-label={`${n.index + 1}. ${s.lesson.title}${isDraft ? ` (${t("roadmap.draft")})` : ""}${isDone ? ` (${t("roadmap.done")})` : ""}`}
                      className={`flex size-14 items-center justify-center rounded-full text-lg font-bold ${
                        isDone ? "bg-transparent" : isDraft ? "border-4 border-dashed border-muted bg-card text-muted" : "border-4 border-accent bg-card text-accent hover:bg-accent-soft"
                      }`}
                    >
                      {isDone ? <Medal /> : n.index + 1}
                    </Link>
                  </foreignObject>
                  <foreignObject x={n.x - 84} y={n.y + 32} width={168} height={52}>
                    <Link href={href} tabIndex={-1} aria-hidden="true" className="line-clamp-2 break-keep break-anywhere text-center text-sm font-medium leading-tight hover:text-accent">
                      {isDraft && <span className="badge mr-1 bg-warn-soft text-warn">{t("roadmap.draft")}</span>}
                      {s.lesson.title}
                    </Link>
                  </foreignObject>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
