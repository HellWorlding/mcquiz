import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import { LEARNING_MODES, modeHasContent, type ModeOverview } from "../../domain/category";

/**
 * 첫 화면 학습 모드 2x2 (D-049). 칸을 누르면 `/learn/<mode>` 로 간다.
 * 볼 수 있는 내용이 없는 모드는 "준비 중" 으로 누를 수 없게 둔다 (내용이 생기면 저절로 켜진다).
 * overview 가 null 이면 읽기 모델이 오는 중이다: 네 칸을 바로 누를 수 있는 링크로 그리고, 칸마다 pending 자리를 둔다 (2026-12-26 결정).
 * 아직 모르는 빈 모드를 눌러도 모드 화면이 "준비 중" 으로 알려 준다(ModeList 의 empty 단계).
 */
export async function ModeGrid({ overview, pending }: { overview: ModeOverview | null; pending?: React.ReactNode }) {
  const t = await getT();
  return (
    <nav aria-label={t("mode.title")}>
      <ul className="grid grid-cols-2 gap-3">
        {LEARNING_MODES.map((mode) => {
          const body = (
            <>
              <span className="text-lg font-bold break-keep [overflow-wrap:anywhere]">{t(`learn.mode.${mode}`)}</span>
              <span className="text-sm text-muted break-keep [overflow-wrap:anywhere]">{t(`mode.${mode}_desc`)}</span>
            </>
          );
          return (
            <li key={mode} className="flex">
              {overview === null || modeHasContent(overview, mode) ? (
                <Link href={`/learn/${mode}`} className="card flex min-h-28 w-full min-w-0 flex-col gap-1 transition hover:border-accent active:scale-[0.98]">
                  {body}
                  {overview === null && <span className="mt-auto">{pending}</span>}
                </Link>
              ) : (
                <div aria-disabled="true" className="card flex min-h-28 w-full min-w-0 flex-col gap-1 opacity-60">
                  {body}
                  <span className="badge mt-auto self-start bg-border/60 text-muted">{t("learn.coming_soon")}</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
