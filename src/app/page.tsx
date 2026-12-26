import Link from "next/link";
import { Suspense, cache } from "react";
import { getCurrentUser } from "@/contexts/access/server";
import { LEARNING_MODES, modeHasContent } from "@/contexts/catalog";
import { loadModeOverview } from "@/contexts/catalog/ui/loaders";
import { ModeGrid } from "@/contexts/catalog/ui/components/ModeGrid";
import { loadContinueLines, loadHidden } from "@/contexts/learning/ui/loaders";
import { ContinueLines } from "@/contexts/learning/ui/components/ContinueLines";
import { env } from "@/shared/env";
import { getT } from "@/shared/i18n/server";
import { ContinueSkeleton, ModeBadgeSkeleton } from "./_ui/HomeSkeletons";

/**
 * 첫 화면: 학습 모드 2x2 와 이어서 줄 (D-049). 과목 목록은 모드 안(/learn/<mode>)에서 고른다.
 * 네 모드 칸은 데이터를 기다리지 않고 바로 그린다(바로 누를 수 있는 링크). 칸의 활성("준비 중")·이어서 줄·숨긴 항목 링크는 Suspense 로 뒤따라 온다 (2026-12-26 결정).
 * 경로 틀(loading.tsx)을 두지 않는다: 이 화면은 데이터를 기다리지 않으므로, 누르면 이전 화면이 진행 막대와 함께 남아 있다가 바로 이 화면으로 바뀐다
 * (경로 틀이 있으면 누르는 즉시 본문이 비고, 안쪽 Suspense 틀이 다시 놓여 React 공개 지연이 두 번 쌓인다).
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [{ error }, t] = await Promise.all([searchParams, getT()]);
  // 게스트 모드가 꺼져 있으면 로그인 여부로 화면이 갈리므로 그때만 사용자를 먼저 기다린다
  if (!env.publicGuestAccess && !(await getCurrentUser())) {
    return (
      <section className="mt-10 text-center">
        <h1 className="text-3xl font-bold">MCQuiz</h1>
        <p className="mt-3 text-muted">{t("home.tagline")}</p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/login" className="btn-primary">
            {t("auth.login")}
          </Link>
          <Link href="/signup" className="btn-secondary">
            {t("auth.signup")}
          </Link>
        </div>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-6">
      {error === "forbidden" && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.forbidden")}</p>}
      {error === "link" && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.link_expired")}</p>}
      <h1 className="text-2xl font-bold">{t("mode.title")}</h1>
      <Suspense fallback={<ModeGrid overview={null} pending={<ModeBadgeSkeleton />} />}>
        <HomeModes />
      </Suspense>
      <Suspense fallback={<ContinueSkeleton label={t("common.loading")} title={t("home.continue")} />}>
        <HomeContinue />
      </Suspense>
    </section>
  );
}

/**
 * 첫 화면 데이터 (요청당 한 번, 두 Suspense 가 나눠 쓴다).
 * 숨김·읽기 모델·이어서 줄의 활동 조회는 서로 기다리지 않고 함께 보낸다(이어서 줄은 읽기 모델이 오면 그 뒤를 잇는다).
 * 내가 숨긴 대분류·과목은 첫 화면·이어서 줄에서 뺀다 (D-053). 게스트는 숨김이 없다.
 */
const homeData = cache(() => {
  const userP = getCurrentUser();
  const hiddenP = userP.then((user) => (user ? loadHidden() : undefined));
  const overviewP = loadModeOverview(hiddenP);
  const continuedP = userP.then((user) => (user ? loadContinueLines(overviewP.then((r) => (r.ok ? r.data : null))) : []));
  return { userP, hiddenP, overviewP, continuedP };
});

async function HomeModes() {
  const [overview, t] = await Promise.all([homeData().overviewP, getT()]);
  if (!overview.ok) {
    return (
      <p role="alert" className="card text-bad">
        {t("learn.load_failed")}
      </p>
    );
  }
  return (
    <>
      <ModeGrid overview={overview.data} />
      {!LEARNING_MODES.some((m) => modeHasContent(overview.data, m)) && <p className="card text-sm text-muted">{t("home.empty")}</p>}
    </>
  );
}

async function HomeContinue() {
  const { userP, hiddenP, overviewP, continuedP } = homeData();
  const [user, hidden, overview, continued, t] = await Promise.all([userP, hiddenP, overviewP, continuedP, getT()]);
  // 읽기 모델·이어서 조회가 실패하면 이어서 칸을 그리지 않는다 ("기록 없음" 으로 보이지 않게)
  const lines = overview.ok ? continued : null;
  const hiddenCount = hidden ? hidden.categoryIds.length + hidden.subjectIds.length + hidden.unitIds.length : 0;
  return (
    <>
      {lines && <ContinueLines lines={lines} loggedIn={!!user} />}
      {user && (
        <Link href="/learn/hidden" className="self-start text-sm text-muted hover:text-accent">
          {hiddenCount > 0 ? t("hide.link", { n: hiddenCount }) : t("hide.link_none")}
        </Link>
      )}
    </>
  );
}
