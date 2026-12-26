import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import type { ContinueLine } from "../continue-line";

/**
 * 첫 화면 이어서 줄: "모드 - 짧은 이름" (짧은 이름이 없으면 과목 이름). 최근 활동한 과목부터.
 * 게스트는 기록이 없으므로 로그인 안내만 보인다.
 */
export async function ContinueLines({ lines, loggedIn }: { lines: ContinueLine[]; loggedIn: boolean }) {
  const t = await getT();
  return (
    <section aria-labelledby="home-continue" className="flex flex-col gap-2">
      <h2 id="home-continue" className="text-sm font-semibold text-muted">
        {t("home.continue")}
      </h2>
      {!loggedIn ? (
        <div className="card flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{t("home.guest_hint")}</p>
          <div className="flex gap-2">
            <Link href="/login" className="btn-primary btn-sm">
              {t("auth.login")}
            </Link>
            <Link href="/signup" className="btn-secondary btn-sm">
              {t("auth.signup")}
            </Link>
          </div>
        </div>
      ) : lines.length === 0 ? (
        <p className="card text-sm text-muted">{t("home.continue_empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lines.map((l) => (
            <li key={l.subjectId}>
              <Link href={l.href} data-shell-title={l.label} className="card flex items-center justify-between gap-3 py-3 hover:border-accent">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {t(`learn.mode.${l.mode}`)} - {l.label}
                </span>
                <span aria-hidden="true" className="shrink-0 text-accent">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
