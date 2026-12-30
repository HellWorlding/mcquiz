import type { Metadata } from "next";
import { getT } from "@/shared/i18n/server";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { LazySceneArt } from "./_ui/error-scene/lazy-art";
import { ReturnPathField } from "./_ui/error-scene/path";
import { unauthorizedScene } from "./_ui/error-scene/scenes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("errors.401.title") };
}

/**
 * 401: 페이지가 unauthorized() 를 부르면 이 화면. 보호 경로의 비로그인 접근은 지금도 proxy 가 /login?next= 로 보내므로
 * 여기로 오는 것은 서버 컴포넌트가 직접 unauthorized() 를 부른 경우뿐이다. 404 처럼 모든 페이지의 RSC 에 미리 실리므로 가볍게 둔다.
 */
export default async function Unauthorized() {
  return <ErrorScene {...unauthorizedScene(await getT(), <ReturnPathField />)} art={<LazySceneArt kind="401" />} />;
}
