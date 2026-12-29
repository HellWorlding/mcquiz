import type { Metadata } from "next";
import { getAuthUser } from "@/contexts/access/server";
import { signoutAction } from "@/contexts/access/ui/actions";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { maskEmail } from "./_ui/error-scene/logic";
import { ReturnPathField } from "./_ui/error-scene/client";

export const metadata: Metadata = { title: "권한이 없어요" };

/** 403: 관리 화면(requireAdmin → forbidden())에 관리자가 아닌 계정으로 들어왔을 때. 계정은 토큰에서 읽어(왕복 없음) 가려서 보인다.
 * "다른 계정으로 로그인" 은 로그아웃한 뒤 /login?next=<지금 주소> 로 — 관리자 계정으로 들어오면 이 화면으로 돌아온다 */
export default async function Forbidden() {
  const account = maskEmail((await getAuthUser())?.email);
  return (
    <ErrorScene
      kind="403"
      title="관계자만 들어갈 수 있어요"
      body="관리 화면은 관리자 계정으로만 열려요. 지금 계정에는 권한이 없어요."
      primary={{ label: "처음 화면으로", href: "/" }}
      secondary={{ label: "다른 계정으로 로그인", form: signoutAction, fields: <ReturnPathField /> }}
      footnote={account && `로그인한 계정 · ${account}`}
    />
  );
}
