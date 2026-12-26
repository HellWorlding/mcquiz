"use client";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { analyticsPath, analyticsReferrer, type Audience } from "../analytics";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * GA4 방문 통계. 레이아웃이 운영 배포에서만 그린다(analyticsEnabled).
 * 자동 page_view 는 끄고, 경로가 바뀔 때마다 다듬은 경로(analyticsPath)만 보낸다. 페이지 제목은 늘 "MCQuiz" 다.
 * 기기 구분(audience: me·near)이 있으면 사용자 속성 audience 로 싣는다.
 * GA 속성의 향상된 측정은 반드시 꺼야 한다: 켜져 있으면 주소 변경·사이트 검색·외부 링크 이벤트가 다듬지 않은 주소를 보낸다.
 */
export function Analytics({ measurementId, audience }: { measurementId: string; audience: Audience | null }) {
  const pathname = usePathname();
  // 앱 안에서 옮겨 다닐 때 들어온 곳은 직전 화면이다(document.referrer 는 첫 문서의 값 그대로라 쓰지 않는다)
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const path = analyticsPath(pathname ?? "/");
    // 보내지 않는 경로(인증·OAuth·API)에서는 gtag 를 시작하지도 않고 아무것도 보내지 않는다
    if (!path) return;
    const origin = window.location.origin;
    const location = `${origin}${path}`;
    // 자동 수집 이벤트에도 다듬은 주소가 실리도록 page_location·page_referrer 를 전역으로 먼저 덮어쓴다
    const page = { page_location: location, page_referrer: previous.current ?? analyticsReferrer(document.referrer, origin), page_title: "MCQuiz" };
    previous.current = location;
    if (!window.gtag) {
      // 첫 실행에서 gtag 를 준비한다. gtag.js 가 아직 안 왔어도 dataLayer 에 순서대로 쌓였다가 처리된다(설정 → page_view 순서 보장)
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() {
        // gtag 는 배열이 아니라 arguments 객체를 받아야 한다
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("set", page);
      window.gtag("set", "user_properties", { audience: audience ?? "public" });
      // 광고·구글 신호는 끈다. 기기 구분은 audience 사용자 속성으로만 나누고 traffic_type 은 쓰지 않는다(내부 트래픽 필터가 me 를 지워 버리지 않게)
      // page_location 등은 config 에 넣지 않는다: config 값이 전역 set 보다 우선해서, 이동 뒤에도 자동 이벤트가 첫 화면 주소로 남는다
      window.gtag("config", measurementId, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
    } else {
      window.gtag("set", page);
    }
    window.gtag("event", "page_view", { page_path: path, ...page });
  }, [pathname, measurementId, audience]);
  if (!analyticsPath(pathname ?? "/")) return null;
  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />;
}
