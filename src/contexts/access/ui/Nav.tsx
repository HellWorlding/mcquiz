import { getCurrentUser } from "../infrastructure/session";
import { NavBar } from "./components/NavBar";

/** 머리 줄: 로그인·관리자 여부만 서버에서 읽고, 그리기·메뉴 시트·나가기 확인은 NavBar(클라이언트)가 한다 */
export async function Nav() {
  const user = await getCurrentUser();
  return <NavBar signedIn={!!user} isAdmin={!!user?.isAdmin} />;
}
