"use client";
import Link from "next/link";
import { ErrorScene } from "./_ui/error-scene/ErrorScene";
import { useReturnPath } from "./_ui/error-scene/client";

/**
 * 401: 페이지가 unauthorized() 를 부르면 이 화면. 보호 경로의 비로그인 접근은 지금도 proxy 가 /login?next= 로 보내므로
 * 여기로 오는 것은 서버 컴포넌트가 직접 unauthorized() 를 부른 경우뿐이다.
 */
export default function Unauthorized() {
  const back = useReturnPath();
  return (
    <ErrorScene
      kind="401"
      title="로그인이 필요해요"
      body="저장함과 풀이 기록은 내 계정에 쌓여요. 로그인하면 보던 화면으로 바로 돌아와요."
      primary={{ label: "로그인하고 돌아가기", href: `/login?next=${encodeURIComponent(back)}` }}
      secondary={{ label: "새로 가입하기", href: "/signup" }}
      footnote={
        <Link href="/" className="inline-flex min-h-11 items-center px-2 text-accent">
          로그인 없이 공개 과목 둘러보기 ›
        </Link>
      }
    />
  );
}
