import { getT } from "@/shared/i18n/server";
import type { LessonMeta } from "../../domain/lesson";
import type { RoadmapStop, RoadmapTrackOption } from "../../domain/roadmap";
import { TrackPicker } from "./TrackPicker";
import { ZigzagMap, type ZigzagStop } from "./ZigzagMap";

/**
 * 로드맵 지도 (/learn/roadmap/<대분류>/<과목>): 한 줄 3칸, 줄마다 왼쪽 → 오른쪽(1 2 3 / 4 5 6)으로 레슨 칸이 놓이고 길이 지그재그로 잇는다. 잠금 없음 — 어느 칸이든 누르면 그 레슨으로 간다.
 * 수료한 칸은 메달, 아닌 칸은 번호. 단원이 바뀌는 첫 칸에는 단원 이름을 위에 띄운다(2줄까지, 레슨 제목과 같으면 생략). 이름표는 칸 아래(3줄까지).
 * 받은 값은 이미 정렬·거른 것(buildRoadmap)이고 수료 여부만 id 집합으로 받는다. 본문은 읽지 않는다. 지도 그리기는 ZigzagMap(키워드 요약 목차와 같이 씀).
 * 트랙이 둘 이상이면 위에 트랙 고르기(?track=). 초안 칸(편집자에게만 보임)은 점선 + "초안" 표시.
 * 주소는 page 가 준다: base = 과목 주소, lessonHref = 레슨 주소(단원 칸은 page 가 단원 목록으로 만든다, 주소 2/4).
 */
export async function RoadmapMap({ base, lessonHref, subjectName, stops, completedIds, options, trackId }: { base: string; lessonHref: (lesson: LessonMeta, query: string) => string; subjectName: string; stops: RoadmapStop[]; completedIds: string[]; options: RoadmapTrackOption[]; trackId: string | null }) {
  const t = await getT();
  const done = new Set(completedIds);
  // 수료 n/N 은 게시된 레슨만 센다(편집자에게 보이는 초안 칸은 분모에 넣지 않는다)
  const progress = options.find((o) => o.trackId === trackId);
  const hasDraft = stops.some((s) => s.lesson.status === "draft");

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

      <TrackPicker base={base} options={options} trackId={trackId} />

      {stops.length === 0 ? (
        <p className="card text-center text-muted">{t("roadmap.empty")}</p>
      ) : (
        <ZigzagMap
          label={t("roadmap.map_label")}
          stops={stops.map((s, i): ZigzagStop => {
            const isDraft = s.lesson.status === "draft";
            const isDone = !isDraft && done.has(s.lesson.id);
            return {
              key: s.lesson.id,
              title: s.lesson.title,
              label: s.firstOfUnit ? s.unitTitle : null,
              href: lessonHref(s.lesson, trackId ? `?track=${encodeURIComponent(trackId)}` : ""),
              tone: isDone ? "done" : isDraft ? "draft" : "open",
              ariaLabel: `${i + 1}. ${s.lesson.title}${isDraft ? ` (${t("roadmap.draft")})` : ""}${isDone ? ` (${t("roadmap.done")})` : ""}`,
              badge: isDraft ? <span className="badge mr-1 bg-warn-soft text-warn">{t("roadmap.draft")}</span> : undefined,
            };
          })}
        />
      )}
    </section>
  );
}
