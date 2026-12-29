import type { Metadata } from "next";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { RequestedPath } from "./_ui/error-scene/client";
import { notFoundScene } from "./_ui/error-scene/scenes";

export const metadata: Metadata = { title: "페이지를 찾을 수 없어요" };

/**
 * 404. 없는 주소·지워진 과목, 그리고 RLS 가 숨긴 제한 과목(notFound())도 여기로 온다 — 과목이 있다는 사실을 드러내지 않게
 * 과목 이름은 쓰지 않고, 찾던 주소(사용자가 연 경로 그대로)만 보인다.
 */
export default function NotFound() {
  return <ErrorScene {...notFoundScene(<RequestedPath />)} />;
}
