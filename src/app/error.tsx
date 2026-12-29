"use client";
import { BoundaryScene } from "./_ui/error-scene/client";

/**
 * 라우트 오류 화면. 가장 흔한 원인은 새 버전이 배포된 뒤 열어 둔 옛 화면이 서버를 부른 경우라,
 * 새로고침하면 대개 해결된다(500). 브라우저가 오프라인이거나 요청이 네트워크에서 끊겼으면 503 으로 보이고 혼자 다시 시도한다.
 * 풀이 진행은 세션에 저장되므로 같은 주소로 돌아오면 이어서 풀 수 있다.
 */
export default function RouteError(props: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  return <BoundaryScene {...props} />;
}
