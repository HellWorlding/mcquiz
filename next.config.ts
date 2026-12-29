import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 오류 화면 글꼴은 파일 이름에 판 번호(-v1)를 붙이므로 오래 캐시한다. 바꿀 때는 새 이름으로
  async headers() {
    return [{ source: "/fonts/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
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
