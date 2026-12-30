import type { Metadata } from "next";
import { getAuthUser } from "@/contexts/access/server";
import { signoutAction } from "@/contexts/access/ui/actions";
import { getT } from "@/shared/i18n/server";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { LazySceneArt } from "./_ui/error-scene/lazy-art";
import { maskEmail } from "./_ui/error-scene/logic";
import { ReturnPathField } from "./_ui/error-scene/path";
import { forbiddenScene } from "./_ui/error-scene/scenes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("errors.403.meta") };
}

/** 403: 관리 화면(requireAdmin → forbidden())에 관리자가 아닌 계정으로 들어왔을 때. 계정은 토큰에서 읽어(왕복 없음) 가려서 보인다.
 * "다른 계정으로 로그인" 은 로그아웃한 뒤 /login?next=<지금 주소> 로 — 관리자 계정으로 들어오면 이 화면으로 돌아온다.
 * 모든 페이지의 RSC 에 미리 실리므로 그림은 뜬 뒤에 받는다(LazySceneArt) */
export default async function Forbidden() {
  const [user, t] = await Promise.all([getAuthUser(), getT()]);
  return <ErrorScene {...forbiddenScene(t, maskEmail(user?.email), signoutAction, <ReturnPathField />)} art={<LazySceneArt kind="403" />} />;
}
