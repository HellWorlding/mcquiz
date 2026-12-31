import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuthUser } from "@/contexts/access/server";
import { subjectHref, subjectLabel, unitSegments } from "@/contexts/catalog";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { buildRoadmap, lessonHref, printHref } from "@/contexts/curriculum";
import { loadLessonMap } from "@/contexts/curriculum/ui/loaders";
import { RoadmapMap } from "@/contexts/curriculum/ui/components/RoadmapMap";
import { LessonImageUpload } from "@/contexts/curriculum/ui/components/LessonImageUpload";
import { TrackAdmin } from "@/contexts/curriculum/ui/components/TrackAdmin";
import { isCompleted } from "@/contexts/learning";
import { loadHiddenUnitIds, loadLessonProgress } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";
import { crumbCategoryName, firstParam, locate, queryOf, redirectOldAddress, requestPath, type SearchParams } from "../../../_address/locate";
import { SubjectCrumbs } from "../../../_address/Crumbs";

/**
 * 학습 로드맵 모드의 과목 화면 /learn/roadmap/<대분류>/<과목>: 지그재그 지도. 레슨은 메타만(본문 없음), 세션 클라이언트 + RLS 로 게시된 것만 읽는다(편집자는 초안도).
 * 트랙은 ?track= 으로 고른다(기억하지 않음). 진도 조회가 실패해도 지도는 보인다(수료 표시만 빈다).
 * 게스트: 레슨 표는 anon 에 열려 있지 않고 게스트용 읽기 모델 함수도 없다 → 받은 주소 그대로 로그인으로 보낸다(요약 화면과 같게). 읽을 수 없는 과목은 404.
 * 옛 /learn/roadmap/<과목 id>/print 도 이 자리로 와서 지금 주소로 넘어간다.
 */
export default async function RoadmapPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(requestPath("roadmap", [cat, seg], queryOf(sp)))}`);
  const t = await getT();
  if ((await redirectOldAddress("roadmap", cat, [seg], sp)) === null) return <p role="alert" className="card text-bad">{t("roadmap.load_failed")}</p>;
  const loc = await locate("roadmap", { category: cat, subject: seg }, { query: queryOf(sp) });
  if (!loc) return <p role="alert" className="card text-bad">{t("roadmap.load_failed")}</p>;
  const id = loc.subject.id;
  const wanted = firstParam(sp.track);
  const unitsP = listUnits(id);
  // 숨긴 단원(하위 포함)의 레슨은 지도에서 뺀다 (D-053). 숨김 조회도 같은 묶음에서 함께 보낸다
  const [subject, map, units, progress, hiddenUnits, catName] = await Promise.all([getSubject(id), loadLessonMap(id), unitsP, loadLessonProgress(id).catch(() => []), loadHiddenUnitIds(unitsP), crumbCategoryName(loc)]);
  if (!subject) notFound();
  if (!map.lessons.ok || !map.tracks.ok) return <p role="alert" className="card text-bad">{t("roadmap.load_failed")}</p>;
  const lessons = map.lessons.data.filter((l) => !hiddenUnits.has(l.unitId));
  const completedIds = progress.filter(isCompleted).map((p) => p.lessonId);
  const { stops, options, trackId } = buildRoadmap(lessons, units, map.tracks.data, {
    wanted,
    completed: new Set(completedIds),
    includeEmpty: map.canEdit,
  });
  const base = subjectHref("roadmap", loc.address);
  return (
    <>
      <SubjectCrumbs mode="roadmap" address={loc.address} categoryName={catName} subjectName={subjectLabel(subject)} />
      <div className="flex flex-col gap-4">
        {stops.length > 0 && (
          <Link href={printHref(base)} className="btn-secondary btn-sm self-end">
            {t("print.open")}
          </Link>
        )}
        <RoadmapMap base={base} lessonHref={(l, query) => lessonHref(base, unitSegments(units, l.unitId), l, query)} subjectName={subject.name} stops={stops} completedIds={completedIds} options={options} trackId={trackId} />
        {map.canEdit && <TrackAdmin subjectId={id} tracks={map.tracks.data} />}
        {map.canEdit && <LessonImageUpload subjectId={id} />}
      </div>
    </>
  );
}
