"use client";
import "./globals.css";
import { LangProvider } from "@/shared/i18n/client";
import { t } from "@/shared/i18n/messages";
import { BoundaryScene, useDocumentLang } from "./_ui/error-scene/client";

/**
 * 루트 레이아웃까지 깨졌을 때의 오류 화면. 루트 레이아웃 대신 그려지므로 html·body·전역 스타일을 스스로 갖는다.
 * 언어 공급자도 없으므로 lang 쿠키(없으면 <html lang>, 그것도 없으면 한국어)로 고른다 — 오프라인에서도 문서에서만 읽는다
 */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  const lang = useDocumentLang();
  return (
    <html lang={lang} className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>{t(lang, "errors.page_title")}</title>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-8 pt-4">
          <LangProvider lang={lang}>
            <BoundaryScene {...props} />
          </LangProvider>
        </main>
      </body>
    </html>
  );
}
