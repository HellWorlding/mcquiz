import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { getSubject, listLessonCheckIds, listUnits } from "@/contexts/catalog/ui/loaders";
import { lessonPageCount, lessonPages } from "@/contexts/curriculum";
import { loadLesson, loadNextLesson } from "@/contexts/curriculum/ui/loaders";
import { lessonPageImagesAction } from "@/contexts/curriculum/ui/actions";
import { LessonReader } from "@/contexts/curriculum/ui/components/LessonReader";
import { isCompleted, resumePage } from "@/contexts/learning";
import { recordLessonPageAction } from "@/contexts/learning/ui/actions";
import { loadCheckQuestions, loadLessonProgress } from "@/contexts/learning/ui/loaders";
import { LessonCheck } from "@/contexts/learning/ui/components/LessonCheck";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "레슨" };

/**
 * 레슨 책 보기 (/learn/roadmap/[id]/lesson/[lessonId]): 본문을 쪽 단위로 읽고 개념 확인을 푼다.
 * 세션 클라이언트 + RLS 로 읽는다 — 읽을 수 없는 과목·학습자에게 초안인 레슨은 404(편집자는 초안도 열람, "초안" 배지).
 * 게스트는 로그인으로 보낸다(레슨 표는 anon 에 열려 있지 않다). 수료는 화면에서 계산하지 않고 DB 함수 결과만 쓴다.
 * 본문의 그림은 쪽을 볼 때 서명 URL 맵(lessonPageImages)을 받아 mcq-image 만 그리고, 나머지는 자리 표시(렌더 계약: replaceImages).
 */
export default async function LessonPage({ params, searchParams }: { params: Promise<{ id: string; lessonId: string }>; searchParams: Promise<{ track?: string | string[] }> }) {
  const [{ id, lessonId }, { track }] = await Promise.all([params, searchParams]);
  const trackParam = Array.isArray(track) ? track[0] : track;
  const query = trackParam ? `?track=${encodeURIComponent(trackParam)}` : "";
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/learn/roadmap/${id}/lesson/${lessonId}${query}`)}`);

  const [subject, loaded, progress, checks, nextLesson] = await Promise.all([
    getSubject(id),
    loadLesson(lessonId),
    loadLessonProgress(id).catch(() => []),
    listLessonCheckIds(lessonId).then(loadCheckQuestions).catch(() => null),
    loadNextLesson(id, lessonId, listUnits(id), trackParam).catch(() => null),
  ]);
  if (!subject) notFound();
  const t = await getT();
  if (!loaded.lesson.ok) return <p role="alert" className="card text-bad">{t("lesson.load_failed")}</p>;
  const lesson = loaded.lesson.data;
  if (!lesson || lesson.subjectId !== id) notFound();
  if (!checks) return <p role="alert" className="card text-bad">{t("lesson.load_failed")}</p>;

  const pageCount = lessonPageCount(lesson.bodyMd);
  const pages = lessonPages(lesson.bodyMd);
  const next = nextLesson ? { href: `/learn/roadmap/${id}/lesson/${nextLesson.lessonId}${query}`, title: nextLesson.title } : null;
  const mine = progress.find((p) => p.lessonId === lesson.id) ?? null;

  return (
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
      backHref={`/learn/roadmap/${id}${query}`}
      next={next}
      checkCount={checks.length}
      checkPanel={<LessonCheck lessonId={lesson.id} questions={checks} initialProgress={mine} backHref={`/learn/roadmap/${id}${query}`} next={next} />}
      recordPage={recordLessonPageAction}
      loadImages={lessonPageImagesAction}
    />
  );
}
