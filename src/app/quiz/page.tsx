// authoring/ui 묶음 대신 필요한 두 파일만: 묶음은 생성 기능 전체(의존 조립·OpenAI SDK)를 끌고 온다
import { isVariantEnabled } from "@/contexts/authoring/ui/variant-gate";
import { VariantButton } from "@/contexts/authoring/ui/components/VariantButton";
import { getCurrentUser } from "@/contexts/access/server";
import { hashString } from "@/contexts/learning";
import { loadQuiz, type QuizSearchParams } from "@/contexts/learning/ui/loaders";
import { QuizRunner } from "@/contexts/learning/ui/components/QuizRunner";
import { subjectHrefOf } from "@/contexts/catalog/ui/loaders";

export const metadata = { title: "퀴즈" };
// 변형 만들기 서버 액션(예산 50초)이 함수 시간 제한에 끊기지 않게
export const maxDuration = 60;

export default async function QuizPage({ searchParams }: { searchParams: Promise<QuizSearchParams> }) {
  const sp = await searchParams;
  // "나가기" 는 과목 화면의 키워드 주소 (주소 2/4). 주소에 과목이 있으면 풀이 읽기와 함께 풀고, 이어 풀기(?session=)처럼 없으면 퀴즈를 읽은 뒤 푼다
  const hinted = sp.subject ? subjectHrefOf("practice", sp.subject) : null;
  hinted?.catch(() => {});
  const [user, quiz, variantEnabled] = await Promise.all([getCurrentUser(), loadQuiz(sp), isVariantEnabled()]);
  const backHref = !quiz.subjectId ? "/" : quiz.subjectId === sp.subject && hinted ? await hinted : await subjectHrefOf("practice", quiz.subjectId);
  return (
    <QuizRunner
      // 같은 문항 목록이면 같은 key: 첫 답을 저장하며 주소가 ?ids= → ?session= 으로 바뀌거나,
      // 언어 전환처럼 서버가 화면을 다시 그려도 풀이 상태(답·스톱워치·지운 선지)가 유지된다
      key={`${quiz.questions.length}:${hashString(quiz.questions.map((q) => q.id).join(","))}`}
      questions={quiz.questions}
      title={quiz.title}
      subjectId={quiz.subjectId}
      isGuest={!user}
      guestLimit={quiz.guestLimit}
      guestLocked={quiz.guestLocked}
      error={quiz.error}
      guestQuizKey={quiz.guestQuizKey}
      quizKey={quiz.quizKey}
      isAdmin={user?.isAdmin ?? false}
      backHref={backHref}
      seed={quiz.seed}
      resume={quiz.resume}
      notes={quiz.notes}
      savedIds={quiz.savedIds}
      unitLabels={quiz.unitLabels}
      confusedIds={quiz.confusedIds}
      questionNumbers={quiz.questionNumbers}
      VariantButton={variantEnabled ? VariantButton : undefined}
    />
  );
}
