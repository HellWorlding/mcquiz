import Link from "next/link";
import { getCurrentUser } from "@/contexts/access/server";
import { LEARNING_MODES, modeHasContent } from "@/contexts/catalog";
import { loadModeOverview } from "@/contexts/catalog/ui/loaders";
import { ModeGrid } from "@/contexts/catalog/ui/components/ModeGrid";
import { loadContinueLines } from "@/contexts/learning/ui/loaders";
import { ContinueLines } from "@/contexts/learning/ui/components/ContinueLines";
import { env } from "@/shared/env";
import { getT } from "@/shared/i18n/server";

/** 첫 화면: 학습 모드 2x2 와 이어서 줄 (D-049). 과목 목록은 모드 안(/learn/<mode>)에서 고른다 */
export default async function HomePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const [user, t] = await Promise.all([getCurrentUser(), getT()]);
  if (!user && !env.publicGuestAccess) {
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
  const overview = await loadModeOverview();
  // 읽기 모델·이어서 조회가 실패하면 이어서 칸을 그리지 않는다 ("기록 없음" 으로 보이지 않게)
  const lines = !overview.ok ? null : user ? await loadContinueLines(overview.data) : [];
  return (
    <section className="flex flex-col gap-6">
      {error === "forbidden" && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.forbidden")}</p>}
      {error === "link" && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.link_expired")}</p>}
      <h1 className="text-2xl font-bold">{t("mode.title")}</h1>
      {overview.ok ? (
        <>
          <ModeGrid overview={overview.data} />
          {!LEARNING_MODES.some((m) => modeHasContent(overview.data, m)) && <p className="card text-sm text-muted">{t("home.empty")}</p>}
        </>
      ) : (
        <p role="alert" className="card text-bad">
          {t("learn.load_failed")}
        </p>
      )}
      {lines && <ContinueLines lines={lines} loggedIn={!!user} />}
    </section>
  );
}
