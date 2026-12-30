import { notFound } from "next/navigation";
import type { QuizSearchParams } from "@/contexts/learning/ui/loaders";
import { isSessionId } from "@/contexts/learning/ui/quiz-address";
import { QuizScreen } from "../_ui/QuizScreen";

export const metadata = { title: "퀴즈" };
// 변형 만들기 서버 액션(예산 50초)이 함수 시간 제한에 끊기지 않게
export const maxDuration = 60;

/** 풀이 세션 주소 /quiz/<세션 uuid> (주소 4/4). uuid 모양이 아니면 404. 내 세션이 아니면(RLS) 빈 퀴즈 안내 — 옛 ?session= 과 같다 */
export default async function QuizSessionPage({ params, searchParams }: { params: Promise<{ session: string }>; searchParams: Promise<QuizSearchParams> }) {
  const [{ session }, sp] = await Promise.all([params, searchParams]);
  if (!isSessionId(session)) notFound();
  return <QuizScreen sp={{ ...sp, session }} />;
}
