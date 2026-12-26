"use client";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { analyticsPath } from "../analytics";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * GA4 방문 통계. 레이아웃이 운영 배포에서만 그린다(analyticsEnabled).
 * 자동 page_view 는 끄고, 경로가 바뀔 때마다 다듬은 경로(analyticsPath)만 보낸다. 페이지 제목은 늘 "MCQuiz" 다.
 */
export function Analytics({ measurementId }: { measurementId: string }) {
  const pathname = usePathname();
  useEffect(() => {
    const path = analyticsPath(pathname ?? "/");
    if (!path || !window.gtag) return;
    window.gtag("event", "page_view", { page_path: path, page_location: `${window.location.origin}${path}`, page_title: "MCQuiz" });
  }, [pathname]);
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />
      <Script id="ga4-init" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config','${measurementId}',{send_page_view:false,page_title:'MCQuiz'});`}
      </Script>
    </>
  );
}
