import Link from "next/link";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { categoryHref, isLearningMode, isUuid, modeHref } from "@/contexts/catalog";
import { getAuthUser } from "@/contexts/access/server";
import { loadHidden } from "@/contexts/learning/ui/loaders";
import { HideButton } from "@/contexts/learning/ui/components/HideButton";
import { loadModeStep, resolveOldCategorySlug } from "@/contexts/catalog/ui/loaders";
import { ModeList } from "@/contexts/catalog/ui/components/ModeList";
import { getT } from "@/shared/i18n/server";
import { firstParam, queryOf, redirectOldAddress, type SearchParams } from "./locate";
import { modeStepTarget } from "./decide";
import { Crumbs } from "./Crumbs";

const LoadFailed = async () => {
  const t = await getT();
  return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
};

/**
 * 모드별 대분류·과목 목록: /learn/<모드> 와 /learn/<모드>/<대분류 칸> (칸 = 대분류 키워드, 키워드가 빈 대분류는 id, 대분류 없음은 etc).
 * 옛 주소: ?cat=<대분류 id | none> 와 /learn/<모드>/<과목 id> 는 지금 주소로 308. 옛 대분류 키워드는 기록으로 찾아 넘긴다.
 * 단계 건너뛰기: 과목이 하나면 과목 화면으로 넘긴다(307). /learn/<모드> 는 대분류가 하나뿐이어도 그 자리에서 그린다. 볼 수 없는 대분류는 없는 것과 같게 404.
 * 넘김 판단은 decide.ts 의 modeStepTarget(순수).
 */
export async function ModeStepPage({ mode, segment, sp }: { mode: string; segment?: string; sp: SearchParams }) {
  if (!isLearningMode(mode)) notFound();
  if (segment && isUuid(segment)) {
    const old = await redirectOldAddress(mode, segment, [], sp);
    if (old === null) return <LoadFailed />;
  }
  const user = await getAuthUser();
  const editing = !!user && firstParam(sp.edit) === "hide";
  const legacy = segment === undefined ? firstParam(sp.cat) || undefined : undefined;
  const cat = segment ?? legacy;
  // 숨긴 대분류·과목은 모드 목록에서 뺀다 (D-053). 숨기기 모드에서는 과목이 하나 남아도 목록에 머문다. 숨김 조회와 읽기 모델은 함께 기다린다
  const step = await loadModeStep(mode, cat, user ? loadHidden() : undefined, { noSkip: editing });
  if (!step.ok) return <LoadFailed />;
  const data = step.data;
  const target = modeStepTarget(mode, { segment, legacy, editing, sp }, data);
  if (target === "missing") {
    // 로드맵(로그인 전용)의 옛 과목 id 주소: 게스트는 과목이 없든 볼 수 없든 똑같이 로그인으로 보낸다(예전 /learn/roadmap/<id> 와 같은 길, 있는지 드러내지 않는다)
    if (mode === "roadmap" && !user && segment && isUuid(segment)) redirect(`/login?next=${encodeURIComponent(`${modeHref(mode)}/${segment}${queryOf(sp)}`)}`);
    // 옛 대분류 키워드: 기록에서 id 를 찾아 그 칸으로 넘긴다(키워드가 있으면 거기서 한 번 더 지금 칸으로)
    const old = segment && !isUuid(segment) ? await resolveOldCategorySlug(segment) : null;
    if (old?.ok && old.data) permanentRedirect(`${modeHref(mode)}/${old.data}${queryOf(sp)}`);
    notFound();
  }
  if (target) {
    if (target.permanent) permanentRedirect(target.to);
    redirect(target.to);
  }
  if (data.kind === "missing" || data.kind === "subject") notFound(); // 위에서 넘겼다 (타입 좁히기)
  // 숨기기 모드(?edit=hide): "고르세요" 줄의 버튼 하나로 켜고 끈다. 켜졌을 때만 카드 귀퉁이에 숨기기가 나온다 (2026-12-26 결정)
  // 대분류 칸으로 들어왔을 때만 그 칸을 유지한다(/learn/<모드> 는 대분류가 하나여도 그 자리)
  const here = data.kind === "subjects" && cat !== undefined ? categoryHref(mode, data.category) : modeHref(mode);
  const t = await getT();
  const toggle = user ? (
    <Link
      href={editing ? here : `${here}?edit=hide`}
      scroll={false}
      aria-pressed={editing}
      className={`shrink-0 rounded-lg border px-2 py-1 text-xs ${editing ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:border-accent hover:text-accent"}`}
    >
      {editing ? t("hide.done") : t("hide.button")}
    </Link>
  ) : undefined;
  // 경로 한 줄(주소 3/4): 대분류 칸으로 들어온 대분류 화면에만. 대분류 칸 하나뿐이라 지금 화면(링크 아님)이다
  const crumbs = data.kind === "subjects" && cat !== undefined ? [{ name: data.category.name ?? t("learn.other"), href: null }] : [];
  return (
    <>
      <Crumbs items={crumbs} />
      <ModeList
        mode={mode}
        step={data}
        hideToggle={toggle}
        hideSlot={editing ? (kind, id, name) => <HideButton kind={kind} targetId={id} name={name} /> : undefined}
      />
    </>
  );
}
