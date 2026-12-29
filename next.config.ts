import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse"],
  // 사용자 업로드 추출은 워커 스레드에서 pdf-parse 를 읽는다. 배포 함수에 pdf-parse 와 그 의존을 확실히 넣는다
  outputFileTracingIncludes: {
    "/api/authoring/upload": ["./node_modules/pdf-parse/**/*", "./node_modules/pdfjs-dist/**/*", "./node_modules/@napi-rs/canvas*/**/*"],
  },
  experimental: {
    // forbidden()·unauthorized() 로 403·401 화면을 띄운다(forbidden.tsx·unauthorized.tsx)
    authInterrupts: true,
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
