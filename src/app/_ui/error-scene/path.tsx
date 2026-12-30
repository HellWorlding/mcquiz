"use client";
import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useT } from "@/shared/i18n/client";

/* 404·403·401 이 쓰는 작은 클라이언트 조각. 이 화면들은 모든 페이지의 RSC 에 미리 실리므로, 오류 경계용 client.tsx(장면·그림 포함)와 나눠 둔다 */

const noop = () => () => {};

/** 404 의 "찾던 주소". 서버 HTML 과 어긋나지 않게 붙은 뒤에만 보인다 */
export function RequestedPath() {
  const path = usePathname();
  const t = useT();
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted && path ? <>{t("errors.404.requested", { path })}</> : null;
}

/** 로그인 뒤 돌아올 주소 (지금 경로 + 검색어) */
export function useReturnPath(): string {
  const path = usePathname() ?? "/";
  const search = useSyncExternalStore(noop, () => window.location.search, () => "");
  return path + search;
}

/** 폼에 실어 보내는 돌아올 주소 (403 의 "다른 계정으로 로그인", 401 의 "로그인하고 돌아가기") */
export function ReturnPathField() {
  return <input type="hidden" name="next" value={useReturnPath()} />;
}
