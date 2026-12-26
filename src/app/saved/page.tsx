import Link from "next/link";
import { requireUser } from "@/contexts/access/server";
import { listSolvedSubjects, loadSavedBox } from "@/contexts/learning/ui/loaders";
import { SavedBoxView } from "@/contexts/learning/ui/components/SavedBoxView";
// authoring/ui 묶음 대신 필요한 두 파일만: 묶음은 생성 기능 전체(의존 조립·OpenAI SDK)를 끌고 온다
import { isVariantEnabled } from "@/contexts/authoring/ui/variant-gate";
import { VariantButton } from "@/contexts/authoring/ui/components/VariantButton";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "저장된 문항" };
// 변형 만들기 서버 액션(예산 50초)이 함수 시간 제한에 끊기지 않게
export const maxDuration = 60;

export default async function SavedPage({ searchParams }: { searchParams: Promise<{ subject?: string }> }) {
  await requireUser("/saved");
  const t = await getT();
  const { subject } = await searchParams;
  // 한 문제도 풀지 않은 과목은 선택지에 내지 않는다. 주소로 그런 과목을 열면 첫 과목으로 간다
  const [subjects, variantEnabled] = await Promise.all([listSolvedSubjects(), isVariantEnabled()]);
  const current = subjects.find((s) => s.id === subject) ?? subjects[0];
  if (!current) return <p className="card text-muted">{t("saved.no_solved_subject")}</p>;
  // 모의고사 전용 과목의 세트(회차) 목록도 함께 온다: 요약이 읽은 것을 다시 읽지 않는다. 못 읽으면 빈 목록 → 단원 묶기로 후퇴
  const saved = await loadSavedBox(current.id, { examOnly: !!current.examOnly });
  const loadFailed = !saved.ok;
  const { summary, questions, units, roundScores, checkIds, checkAttempted, sets } = saved.ok ? saved.data : { summary: null, questions: [], units: [], roundScores: {} as Record<string, never>, checkIds: [], checkAttempted: 0, sets: [] };
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("saved.title")}</h1>
      <div className="flex flex-wrap gap-2">
        {subjects.map((s) => (
          <Link
            key={s.id}
            href={`/saved?subject=${s.id}`}
            className={`rounded-full border px-3 py-1 text-sm font-semibold ${s.id === current.id ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
          >
            {s.name}
          </Link>
        ))}
      </div>
      {loadFailed && <p role="alert" className="card text-bad">저장된 문항을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>}
      {summary && <SavedBoxView key={current.id} subject={current} summary={summary} questions={questions} units={units} roundScores={roundScores} checkIds={checkIds} checkAttempted={checkAttempted} VariantButton={variantEnabled ? VariantButton : undefined} sets={sets.map((x) => ({ id: x.id, title: x.title, createdAt: x.createdAt }))} />}
    </section>
  );
}
