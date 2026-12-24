import { notFound, redirect } from "next/navigation";
import { isLearningMode } from "@/contexts/catalog";
import { getCurrentUser } from "@/contexts/access/server";
import { loadHidden } from "@/contexts/learning/ui/loaders";
import { HideButton } from "@/contexts/learning/ui/components/HideButton";
import { loadModeStep } from "@/contexts/catalog/ui/loaders";
import { ModeList } from "@/contexts/catalog/ui/components/ModeList";
import { getT } from "@/shared/i18n/server";

/**
 * 모드별 대분류·과목 목록: /learn/[mode], /learn/[mode]?cat=<대분류 id | none>.
 * practice·exam 폴더에는 page 가 없어 /learn/practice·/learn/exam 도 여기로 온다(그 아래 [id] 는 과목 화면).
 * 단계 건너뛰기: 과목이 하나면 과목 화면으로 넘긴다. 볼 수 없는 대분류 값은 없는 것과 같게 404.
 */
export default async function LearnModePage({ params, searchParams }: { params: Promise<{ mode: string }>; searchParams: Promise<{ cat?: string | string[] }> }) {
  const [{ mode }, { cat }] = await Promise.all([params, searchParams]);
  if (!isLearningMode(mode)) notFound();
  const user = await getCurrentUser();
  // 숨긴 대분류·과목은 모드 목록에서 뺀다 (D-053)
  const step = await loadModeStep(mode, (Array.isArray(cat) ? cat[0] : cat) || undefined, user ? await loadHidden() : undefined);
  if (!step.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
  }
  if (step.data.kind === "missing") notFound();
  if (step.data.kind === "subject") redirect(`/learn/${mode}/${step.data.subjectId}`);
  return <ModeList mode={mode} step={step.data} hideSlot={user ? (kind, id, name) => <HideButton kind={kind} targetId={id} name={name} /> : undefined} />;
}
