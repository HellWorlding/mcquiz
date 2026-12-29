"use client";
import "./globals.css";
import { BoundaryScene } from "./_ui/error-scene/client";

/** 루트 레이아웃까지 깨졌을 때의 오류 화면. 루트 레이아웃 대신 그려지므로 html·body·전역 스타일을 스스로 갖는다 */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>오류 · MCQuiz</title>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-8 pt-4">
          <BoundaryScene {...props} />
        </main>
      </body>
    </html>
  );
}
