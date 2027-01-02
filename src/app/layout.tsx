import type { Metadata, Viewport } from "next";
import { Noto_Sans_KR } from "next/font/google";
import "katex/dist/katex.min.css";
import "./globals.css";
import { Nav } from "@/contexts/access/ui/Nav";
import { LangProvider } from "@/shared/i18n/client";
import { getLang } from "@/shared/i18n/server";
import { t } from "@/shared/i18n/messages";
import { env } from "@/shared/env";
import { cookies } from "next/headers";
import { AUDIENCE_COOKIE, analyticsEnabled, audienceOf } from "@/shared/analytics";
import { Analytics } from "@/shared/ui/Analytics";
import { Suspense } from "react";
import { NavProgress } from "./_ui/NavProgress";
import { NavStall } from "./_ui/NavStall";
import { OfflineBand } from "./_ui/OfflineBand";

const font = Noto_Sans_KR({ variable: "--font-app", subsets: ["latin"], weight: ["400", "500", "700"] });

export const metadata: Metadata = {
  metadataBase: new URL(`https://${process.env.NEXT_PUBLIC_CANONICAL_HOST || "mcquiz.site"}`),
  title: { default: "MCQuiz", template: "%s · MCQuiz" },
  description: "객관식(4지·5지선다) 문제를 올리면 바로 퀴즈로 풀 수 있는 앱",
  applicationName: "MCQuiz",
  appleWebApp: { title: "MCQuiz", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#2563eb",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang} className={`${font.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <LangProvider lang={lang}>
          {/* 누르면 바로 움직이는 위쪽 진행 막대 (2026-12-26 결정). 검색어를 읽으므로 Suspense 안 */}
          <Suspense fallback={null}>
            <NavProgress />
          </Suspense>
          <NavStall />
          {/* 끊김 띠와 Nav 를 한 상단 고정 묶음으로: 스크롤해도 띠가 Nav 위에 보인다. Nav 자체의 sticky 는 이 묶음 안에서 움직일 자리가 없어 그대로 둔다.
              Nav 가 body 바로 아래가 아니게 되어 인쇄 규칙(globals.css 의 body > header)이 닿지 않으므로 묶음째 print:hidden */}
          <div className="sticky top-0 z-20 print:hidden">
            <OfflineBand />
            <Nav />
          </div>
          <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-8 pt-4">{children}</main>
          {/* 웹은 한 줄(안내 · 오류 제보 메일), 폰은 안내 문장이 두 줄로 고르게 접히고 제보 메일이 그 아래 줄 */}
          <footer className="mx-auto w-full max-w-3xl px-4 pb-8 text-center text-xs leading-relaxed text-muted/70">
            <span className="block text-balance sm:inline">{t(lang, "footer.disclaimer")}</span>
            {env.adminEmail && (
              <>
                <span aria-hidden className="mx-1.5 hidden sm:inline">·</span>
                <span className="block sm:inline">
                  {t(lang, "footer.report")}{" "}
                  <a href={`mailto:${env.adminEmail}`} className="hover:underline">
                    {env.adminEmail}
                  </a>
                </span>
              </>
            )}
          </footer>
        </LangProvider>
        {analyticsEnabled(env.gaMeasurementId, process.env.VERCEL_ENV) && <Analytics measurementId={env.gaMeasurementId} audience={audienceOf((await cookies()).get(AUDIENCE_COOKIE)?.value)} />}
      </body>
    </html>
  );
}
