import { ModeStepPage } from "../_address/ModeStepPage";
import type { SearchParams } from "../_address/locate";

/** 모드별 대분류 목록 /learn/<모드> (옛 ?cat= 은 /learn/<모드>/<대분류 칸> 으로 넘긴다). 본문은 ModeStepPage */
export default async function LearnModePage({ params, searchParams }: { params: Promise<{ mode: string }>; searchParams: Promise<SearchParams> }) {
  const [{ mode }, sp] = await Promise.all([params, searchParams]);
  return <ModeStepPage mode={mode} sp={sp} />;
}
