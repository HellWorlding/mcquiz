import Link from "next/link";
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
const catValueOf = (cat: string | string[] | undefined) => (Array.isArray(cat) ? cat[0] : cat) || undefined;

export default async function LearnModePage({ params, searchParams }: { params: Promise<{ mode: string }>; searchParams: Promise<{ cat?: string | string[]; edit?: string | string[] }> }) {
  const [{ mode }, { cat, edit }] = await Promise.all([params, searchParams]);
  if (!isLearningMode(mode)) notFound();
  const user = await getCurrentUser();
  const editing = !!user && (Array.isArray(edit) ? edit[0] : edit) === "hide";
  // 숨긴 대분류·과목은 모드 목록에서 뺀다 (D-053). 숨기기 모드에서는 과목이 하나 남아도 목록에 머문다
  // 숨김 조회와 읽기 모델은 함께 기다린다
  const step = await loadModeStep(mode, (Array.isArray(cat) ? cat[0] : cat) || undefined, user ? loadHidden() : undefined, { noSkip: editing });
  if (!step.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
  }
  // 숨기기 모드에서 고른 대분류의 마지막 과목까지 숨기면 그 대분류가 사라진다 → 404 대신 대분류 목록(숨기기 모드 유지)으로
  if (step.data.kind === "missing" && editing && catValueOf(cat)) redirect(`/learn/${mode}?edit=hide`);
  if (step.data.kind === "missing") notFound();
  if (step.data.kind === "subject") redirect(`/learn/${mode}/${step.data.subjectId}`);
  // 숨기기 모드(?edit=hide): "고르세요" 줄의 버튼 하나로 켜고 끈다. 켜졌을 때만 카드 귀퉁이에 숨기기가 나온다 (2026-12-26 결정)
  const catValue = (Array.isArray(cat) ? cat[0] : cat) || undefined;
  const href = (on: boolean) => {
    const q = new URLSearchParams();
    if (catValue) q.set("cat", catValue);
    if (on) q.set("edit", "hide");
    const qs = q.toString();
    return `/learn/${mode}${qs ? `?${qs}` : ""}`;
  };
  const t = await getT();
  const toggle = user ? (
    <Link
      href={href(!editing)}
      scroll={false}
      aria-pressed={editing}
      className={`shrink-0 rounded-lg border px-2 py-1 text-xs ${editing ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:border-accent hover:text-accent"}`}
    >
      {editing ? t("hide.done") : t("hide.button")}
    </Link>
  ) : undefined;
  return (
    <ModeList
      mode={mode}
      step={step.data}
      hideToggle={toggle}
      hideSlot={editing ? (kind, id, name) => <HideButton kind={kind} targetId={id} name={name} /> : undefined}
    />
  );
}
