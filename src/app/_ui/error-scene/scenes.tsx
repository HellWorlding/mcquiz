import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { ErrorScene } from "./ErrorScene";
import { RETRY_EVERY_MS } from "./logic";

/**
 * 오류 화면마다의 문구·버튼 한 곳. 실제 화면(not-found·forbidden·unauthorized·error·504 덮개)과
 * 개발 서버 미리보기(/dev/errors)가 같은 함수를 써서 미리보기가 실제와 어긋나지 않는다. 동작(누르기·폼)은 부르는 쪽이 넘긴다.
 */
export type SceneProps = ComponentProps<typeof ErrorScene>;
type Act = () => void;

const HOME = { label: "처음 화면으로", href: "/" } as const;
const HOME_HARD = { ...HOME, hard: true } as const;

export const notFoundScene = (requestedPath: ReactNode): SceneProps => ({
  kind: "404",
  title: "페이지를 찾을 수 없어요",
  body: "주소가 바뀌었거나 없어진 페이지예요. 찾던 과목은 목록에서 다시 찾을 수 있어요.",
  primary: HOME,
  secondary: { label: "과목 목록 보기", href: "/learn/practice" },
  footnote: requestedPath,
  shortcuts: true,
});

/** 401. 돌아올 주소는 붙은 뒤에 채우는 숨은 칸(ReturnPathField)으로 실어 /login?next=<지금 주소> 로 연다 — 화면이 서버 컴포넌트로 남는다 */
export const unauthorizedScene = (returnPath: ReactNode): SceneProps => ({
  kind: "401",
  title: "로그인이 필요해요",
  body: "저장함과 풀이 기록은 내 계정에 쌓여요. 로그인하면 보던 화면으로 바로 돌아와요.",
  primary: { label: "로그인하고 돌아가기", form: "/login", fields: returnPath },
  secondary: { label: "새로 가입하기", href: "/signup" },
  footnote: (
    <Link href="/" className="inline-flex min-h-11 items-center px-2 text-accent">
      로그인 없이 공개 과목 둘러보기 ›
    </Link>
  ),
});

export const forbiddenScene = (account: string | null, signOut: (formData: FormData) => void | Promise<void>, fields: ReactNode): SceneProps => ({
  kind: "403",
  title: "관계자만 들어갈 수 있어요",
  body: "관리 화면은 관리자 계정으로만 열려요. 지금 계정에는 권한이 없어요.",
  primary: HOME,
  secondary: { label: "다른 계정으로 로그인", form: signOut, fields },
  footnote: account && `로그인한 계정 · ${account}`,
});

export const serverErrorScene = (digest: string | null, reload: Act, again: Act): SceneProps => ({
  kind: "500",
  title: "그리다가 연필이 부러졌어요",
  body: "새 버전이 막 배포됐다면 새로고침으로 대부분 해결돼요. 풀던 퀴즈는 그대로 이어져요.",
  primary: { label: "새로고침", onClick: reload },
  secondary: HOME_HARD,
  footnote: (
    <>
      {digest && <p>오류 코드 · {digest} (문의할 때 알려 주세요)</p>}
      <button type="button" onClick={again} className="mt-1 min-h-11 px-2 text-accent underline-offset-2 hover:underline">
        다시 시도
      </button>
    </>
  ),
});

/** 503. online: 브라우저 연결, auto: 자동 시도 중, left: 다음 시도까지 남은 초 */
export const unavailableScene = ({ online, auto, left }: { online: boolean; auto: boolean; left: number }, retryNow: Act): SceneProps => {
  const resume = "풀던 화면은 다시 연결되면 이어서 볼 수 있어요.";
  const total = RETRY_EVERY_MS / 1000;
  return {
    kind: "503",
    title: online ? "서버가 잠깐 쉬고 있어요" : "인터넷 연결이 끊겼어요",
    body: !online ? "인터넷이 다시 연결되면 바로 다시 시도할게요." : auto ? `${resume} ${left}초 뒤에 다시 연결해 볼게요.` : `${resume} 아래 버튼으로 다시 시도해 주세요.`,
    primary: { label: "지금 다시 시도", onClick: retryNow },
    secondary: HOME_HARD,
    footnote: !online || auto ? undefined : "자동 시도를 멈췄어요",
    children: auto && (
      <div aria-hidden="true" className="mb-2 h-2 overflow-hidden rounded bg-(--es-tint) dark:bg-(--es-tint-dark)">
        <div className="h-2 rounded bg-(--es-accent) motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear" style={{ width: `${((total - left) / total) * 100}%` }} />
      </div>
    ),
  };
};

export const STALL_TITLE = "응답이 너무 늦어요";

export const stallScene = (again: Act): SceneProps => ({
  kind: "504",
  title: STALL_TITLE,
  body: "30초 동안 서버가 답하지 않았어요. 인터넷이 느리거나 서버가 바빠요. 다시 시도하면 가려던 화면을 새로 열어요.",
  primary: { label: "다시 시도", onClick: again },
  secondary: HOME_HARD,
});
