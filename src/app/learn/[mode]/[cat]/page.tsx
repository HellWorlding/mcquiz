import { ModeStepPage } from "../../_address/ModeStepPage";
import type { SearchParams } from "../../_address/locate";

/** 모드의 대분류 화면 /learn/<모드>/<대분류 칸 | etc> (옛 /learn/<모드>/<과목 id> 는 과목 주소로 넘긴다). 본문은 ModeStepPage */
export default async function LearnCategoryPage({ params, searchParams }: { params: Promise<{ mode: string; cat: string }>; searchParams: Promise<SearchParams> }) {
  const [{ mode, cat }, sp] = await Promise.all([params, searchParams]);
  return <ModeStepPage mode={mode} segment={cat} sp={sp} />;
}
