import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { MsgKey } from "@/shared/i18n/messages";
import type { ErrorScene } from "./ErrorScene";
import { RETRY_EVERY_MS } from "./logic";

/**
 * 오류 화면마다의 문구·버튼 한 곳. 실제 화면(not-found·forbidden·unauthorized·error·504 덮개)과
 * 개발 서버 미리보기(/dev/errors)가 같은 함수를 써서 미리보기가 실제와 어긋나지 않는다. 동작(누르기·폼)은 부르는 쪽이 넘긴다.
 * 문구는 messages.ts 의 errors.* (한영 두 벌). 번역 함수는 부르는 쪽이 넘긴다: 서버 getT(), 클라이언트 useT()
 */
export type SceneProps = ComponentProps<typeof ErrorScene>;
export type SceneT = (key: MsgKey, vars?: Record<string, string | number>) => string;
type Act = () => void;

const home = (t: SceneT) => ({ label: t("errors.home"), href: "/" }) as const;
const homeHard = (t: SceneT) => ({ ...home(t), hard: true }) as const;

/** 웹 시안의 "자주 가는 곳" (넓은 화면에서만) */
const SHORTCUTS = [
  ["/learn/practice", "errors.shortcut.practice"],
  ["/learn/roadmap", "errors.shortcut.roadmap"],
  ["/saved", "errors.shortcut.saved"],
  ["/weak", "errors.shortcut.weak"],
] as const satisfies readonly (readonly [string, MsgKey])[];

export const notFoundScene = (t: SceneT, requestedPath: ReactNode): SceneProps => ({
  kind: "404",
  title: t("errors.404.title"),
  body: t("errors.404.body"),
  primary: home(t),
  secondary: { label: t("errors.404.subjects"), href: "/learn/practice" },
  footnote: requestedPath,
  shortcuts: { title: t("errors.shortcuts"), links: SHORTCUTS.map(([href, key]) => ({ href, label: t(key) })) },
});

/** 401. 돌아올 주소는 붙은 뒤에 채우는 숨은 칸(ReturnPathField)으로 실어 /login?next=<지금 주소> 로 연다 — 화면이 서버 컴포넌트로 남는다 */
export const unauthorizedScene = (t: SceneT, returnPath: ReactNode): SceneProps => ({
  kind: "401",
  title: t("errors.401.title"),
  body: t("errors.401.body"),
  primary: { label: t("errors.401.login"), form: "/login", fields: returnPath },
  secondary: { label: t("errors.401.signup"), href: "/signup" },
  footnote: (
    <Link href="/" className="inline-flex min-h-11 items-center px-2 text-accent">
      {t("errors.401.browse")}
    </Link>
  ),
});

export const forbiddenScene = (t: SceneT, account: string | null, signOut: (formData: FormData) => void | Promise<void>, fields: ReactNode): SceneProps => ({
  kind: "403",
  title: t("errors.403.title"),
  body: t("errors.403.body"),
  primary: home(t),
  secondary: { label: t("errors.403.switch"), form: signOut, fields },
  footnote: account && t("errors.403.account", { account }),
});

export const serverErrorScene = (t: SceneT, digest: string | null, reload: Act, again: Act): SceneProps => ({
  kind: "500",
  title: t("errors.500.title"),
  body: t("errors.500.body"),
  primary: { label: t("errors.500.reload"), onClick: reload },
  secondary: homeHard(t),
  footnote: (
    <>
      {digest && <p>{t("errors.500.digest", { digest })}</p>}
      <button type="button" onClick={again} className="mt-1 min-h-11 px-2 text-accent underline-offset-2 hover:underline">
        {t("errors.retry")}
      </button>
    </>
  ),
});

/** 503. online: 브라우저 연결, auto: 자동 시도 중, left: 다음 시도까지 남은 초 */
export const unavailableScene = (t: SceneT, { online, auto, left }: { online: boolean; auto: boolean; left: number }, retryNow: Act): SceneProps => {
  const total = RETRY_EVERY_MS / 1000;
  return {
    kind: "503",
    title: t(online ? "errors.503.title_online" : "errors.503.title_offline"),
    body: !online ? t("errors.503.body_offline") : auto ? t("errors.503.body_auto", { n: left }) : t("errors.503.body_manual"),
    primary: { label: t("errors.503.retry_now"), onClick: retryNow },
    secondary: homeHard(t),
    footnote: !online || auto ? undefined : t("errors.503.stopped"),
    children: auto && (
      <div aria-hidden="true" className="mb-2 h-2 overflow-hidden rounded bg-(--es-tint) dark:bg-(--es-tint-dark)">
        <div className="h-2 rounded bg-(--es-accent) motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear" style={{ width: `${((total - left) / total) * 100}%` }} />
      </div>
    ),
  };
};

export const stallScene = (t: SceneT, again: Act): SceneProps => ({
  kind: "504",
  title: t("errors.504.title"),
  body: t("errors.504.body"),
  primary: { label: t("errors.retry"), onClick: again },
  secondary: homeHard(t),
});
