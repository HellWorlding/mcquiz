"use client";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { useReturnPath } from "./_ui/error-scene/client";
import { unauthorizedScene } from "./_ui/error-scene/scenes";

/**
 * 401: 페이지가 unauthorized() 를 부르면 이 화면. 보호 경로의 비로그인 접근은 지금도 proxy 가 /login?next= 로 보내므로
 * 여기로 오는 것은 서버 컴포넌트가 직접 unauthorized() 를 부른 경우뿐이다.
 */
export default function Unauthorized() {
  return <ErrorScene {...unauthorizedScene(useReturnPath())} />;
}
