"use client";
import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ErrorScene } from "./ErrorScene";

const noop = () => () => {};

/** 404 의 "찾던 주소". 서버 HTML 과 어긋나지 않게 붙은 뒤에만 보인다 */
export function RequestedPath() {
  const path = usePathname();
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted && path ? <>찾던 주소 · {path}</> : null;
}

/** 로그인 뒤 돌아올 주소 (지금 경로 + 검색어) */
export function useReturnPath(): string {
  const path = usePathname() ?? "/";
  const search = useSyncExternalStore(noop, () => window.location.search, () => "");
  return path + search;
}

/** 폼에 실어 보내는 돌아올 주소 (403 의 "다른 계정으로 로그인") */
export function ReturnPathField() {
  return <input type="hidden" name="next" value={useReturnPath()} />;
}

type BoundaryProps = { error: unknown; reset: () => void; retry?: () => void };

/** error.tsx·global-error.tsx 공통 500 화면: 새로고침이 주된 해결책, 작은 "다시 시도" 는 이 화면만 다시 불러온다 */
export function BoundaryScene({ error, reset, retry }: BoundaryProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const again = retry ?? reset;
  const digest = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <ErrorScene
      kind="500"
      title="그리다가 연필이 부러졌어요"
      body="새 버전이 막 배포됐다면 새로고침으로 대부분 해결돼요. 풀던 퀴즈는 그대로 이어져요."
      primary={{ label: "새로고침", onClick: () => window.location.reload() }}
      secondary={{ label: "처음 화면으로", href: "/", hard: true }}
      footnote={
        <>
          {digest && <p>오류 코드 · {digest} (문의할 때 알려 주세요)</p>}
          <button type="button" onClick={again} className="mt-1 min-h-11 px-2 text-accent underline-offset-2 hover:underline">
            다시 시도
          </button>
        </>
      }
    />
  );
}
