import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getAuthUser } from "@/contexts/access/server";
import { splitLessonSegments, subjectHref, subjectLabel, unitSegments } from "@/contexts/catalog";
import { getSubject, listLessonCheckIds, listUnits } from "@/contexts/catalog/ui/loaders";
import { lessonHref, lessonPageCount, lessonPages } from "@/contexts/curriculum";
import { loadLesson, loadNextLesson, resolveLesson } from "@/contexts/curriculum/ui/loaders";
import { lessonPageImagesAction } from "@/contexts/curriculum/ui/actions";
import { LessonReader } from "@/contexts/curriculum/ui/components/LessonReader";
import { isCompleted, resumePage } from "@/contexts/learning";
import { recordLessonPageAction } from "@/contexts/learning/ui/actions";
import { loadCheckQuestions, loadLessonProgress } from "@/contexts/learning/ui/loaders";
import { LessonCheck } from "@/contexts/learning/ui/components/LessonCheck";
import { getT } from "@/shared/i18n/server";
import { crumbCategoryName, firstParam, locate, queryOf, redirectOldAddress, requestPath, type SearchParams } from "../../../../_address/locate";
import { SubjectCrumbs } from "../../../../_address/Crumbs";
import { movedTo, withUnits } from "../../../../_address/decide";

export const metadata = { title: "레슨" };

/**
 * 레슨 책 보기 (/learn/roadmap/<대분류>/<과목>/<단원 칸…>/lesson/<레슨 칸>): 본문을 쪽 단위로 읽고 개념 확인을 푼다.
 * 옛 /learn/roadmap/<과목 id>/lesson/<레슨 id> 와 단원 칸 없는 짧은 주소 …/<과목>/lesson/<레슨 id>(첫 화면 이어서 줄) 도 이 자리로 와서 지금 주소로 넘어간다.
 * 세션 클라이언트 + RLS 로 읽는다 — 읽을 수 없는 과목·학습자에게 초안인 레슨은 404(편집자는 초안도 열람, "초안" 배지).
 * 게스트는 받은 주소 그대로 로그인으로 보낸다(레슨 표는 anon 에 열려 있지 않다). 수료는 화면에서 계산하지 않고 DB 함수 결과만 쓴다.
 * 본문의 그림은 쪽을 볼 때 서명 URL 맵(lessonPageImages)을 받아 mcq-image 만 그리고, 나머지는 자리 표시(렌더 계약: replaceImages).
 */
export default async function LessonPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string; rest: string[] }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg, rest }, sp] = await Promise.all([params, searchParams]);
  const trackParam = firstParam(sp.track);
  const query = trackParam ? `?track=${encodeURIComponent(trackParam)}` : "";
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(requestPath("roadmap", [cat, seg, ...rest], queryOf(sp)))}`);
  const t = await getT();
  const failed = <p role="alert" className="card text-bad">{t("lesson.load_failed")}</p>;
  if ((await redirectOldAddress("roadmap", cat, [seg, ...rest], sp)) === null) return failed;
  const parts = splitLessonSegments(rest);
  if (!parts) notFound();
  const loc = await locate("roadmap", { category: cat, subject: seg, units: parts.units }, { tail: ["lesson", parts.lesson], query: queryOf(sp) });
  if (!loc) return failed;
  const id = loc.subject.id;
  const base = subjectHref("roadmap", loc.address);
  // 짧은 주소(단원 칸 없음)는 해석이 단원 목록을 읽지 않았다 → 지금 주소를 만들려고 읽는다
  const units = loc.units ?? (await listUnits(id));
  const found = await resolveLesson(loc.unitId, parts.lesson);
  if (!found.ok) return failed;
  if (!found.data || found.data.lesson.subjectId !== id) notFound();
  const lessonId = found.data.lesson.id;
  if (!found.data.exact) {
    // 단원 칸을 못 만들면(단원이 이 과목 목록에 없음) 넘기지 않고 404 — 짧은 주소로 다시 오는 고리를 막는다
    const segs = withUnits(unitSegments(units, found.data.lesson.unitId));
    const to = segs && movedTo(lessonHref(base, segs, found.data.lesson, queryOf(sp)), requestPath("roadmap", [cat, seg, ...rest], queryOf(sp)));
    if (!to) notFound();
    permanentRedirect(to);
  }

  const [subject, loaded, progress, checks, nextLesson, catName] = await Promise.all([
    getSubject(id),
    loadLesson(lessonId),
    loadLessonProgress(id).catch(() => []),
    listLessonCheckIds(lessonId).then(loadCheckQuestions).catch(() => null),
    loadNextLesson(id, lessonId, Promise.resolve(units)).catch(() => null),
    crumbCategoryName(loc),
  ]);
  if (!subject) notFound();
  if (!loaded.lesson.ok) return failed;
  const lesson = loaded.lesson.data;
  if (!lesson || lesson.subjectId !== id) notFound();
  if (!checks) return failed;

  const pageCount = lessonPageCount(lesson.bodyMd);
  const pages = lessonPages(lesson.bodyMd);
  const next = nextLesson
    ? { href: lessonHref(base, unitSegments(units, nextLesson.unitId), { id: nextLesson.lessonId, slug: nextLesson.slug }, nextLesson.query), title: nextLesson.title }
    : null;
  const mine = progress.find((p) => p.lessonId === lesson.id) ?? null;

  return (
    <>
      <SubjectCrumbs mode="roadmap" address={loc.address} categoryName={catName} subjectName={subjectLabel(subject)} units={units} unitId={lesson.unitId} lessonTitle={lesson.title} />
      <LessonReader
        lessonId={lesson.id}
        subjectId={id}
        subjectName={subject.name}
        title={lesson.title}
        pages={pages}
        pageCount={pageCount}
        startPage={resumePage(mine, pageCount)}
        initialDone={isCompleted(mine)}
        isDraft={lesson.status === "draft"}
        backHref={`${base}${query}`}
        next={next}
        checkCount={checks.length}
        checkPanel={<LessonCheck lessonId={lesson.id} questions={checks} initialProgress={mine} backHref={`${base}${query}`} next={next} />}
        recordPage={recordLessonPageAction}
        loadImages={lessonPageImagesAction}
      />
    </>
  );
}
