"use client";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { analyticsPath, type Audience } from "../analytics";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * GA4 방문 통계. 레이아웃이 운영 배포에서만 그린다(analyticsEnabled).
 * 자동 page_view 는 끄고, 경로가 바뀔 때마다 다듬은 경로(analyticsPath)만 보낸다. 페이지 제목은 늘 "MCQuiz" 다.
 * 기기 구분(audience: me·near)이 있으면 사용자 속성 audience 로 싣는다. me 는 traffic_type=internal 도 붙여 GA 내부 트래픽 필터에 걸리게 한다.
 */
export function Analytics({ measurementId, audience }: { measurementId: string; audience: Audience | null }) {
  const pathname = usePathname();
  useEffect(() => {
    // 첫 실행에서 gtag 를 준비한다. gtag.js 가 아직 안 왔어도 dataLayer 에 순서대로 쌓였다가 처리된다(설정 → page_view 순서 보장)
    if (!window.gtag) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() {
        // gtag 는 배열이 아니라 arguments 객체를 받아야 한다
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("set", "user_properties", { audience: audience ?? "public" });
      window.gtag("config", measurementId, { send_page_view: false, page_title: "MCQuiz", ...(audience === "me" ? { traffic_type: "internal" } : {}) });
    }
    const path = analyticsPath(pathname ?? "/");
    if (!path) return;
    window.gtag("event", "page_view", { page_path: path, page_location: `${window.location.origin}${path}`, page_title: "MCQuiz" });
  }, [pathname, measurementId, audience]);
  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />;
}
