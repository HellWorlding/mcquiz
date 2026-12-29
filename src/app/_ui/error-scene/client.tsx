"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ErrorScene } from "./ErrorScene";
import { EMPTY_RETRY_LOG, RETRY_EVERY_MS, RETRY_MAX, isUnavailable, onRetryStart, onSceneShown, secondsLeft } from "./logic";

const noop = () => () => {};
const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/** 404 의 "찾던 주소". 서버 HTML 과 어긋나지 않게 붙은 뒤에만 보인다 */
export function RequestedPath() {
  const path = usePathname();
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted && path ? <>찾던 주소 · {path}</> : null;
}

/** 로그인 뒤 돌아올 주소 (지금 경로 + 검색어) */
export function useReturnPath(): string {
  const path = usePathname() ?? "/";
  const search = useSyncExternalStore(noop, () => window.location.search, () => "");
  return path + search;
}

/** 폼에 실어 보내는 돌아올 주소 (403 의 "다른 계정으로 로그인") */
export function ReturnPathField() {
  return <input type="hidden" name="next" value={useReturnPath()} />;
}

/** 시도 기록. 다시 시도가 실패하면 오류 화면이 새로 그려지므로 화면 밖(이 탭)에 둔다 */
const retryLog = { ...EMPTY_RETRY_LOG };

type BoundaryProps = { error: unknown; reset: () => void; retry?: () => void };

/** error.tsx·global-error.tsx 공통: 연결이 끊긴 실패면 503(연결을 기다리거나 자동 재시도), 나머지는 500(새로고침) */
export function BoundaryScene({ error, reset, retry }: BoundaryProps) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  useEffect(() => {
    console.error(error);
  }, [error]);
  const again = retry ?? reset;
  if (isUnavailable(error, online)) return <UnavailableScene retry={again} online={online} />;
  const digest = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <ErrorScene
      kind="500"
      title="그리다가 연필이 부러졌어요"
      body="새 버전이 막 배포됐다면 새로고침으로 대부분 해결돼요. 풀던 퀴즈는 그대로 이어져요."
      primary={{ label: "새로고침", onClick: () => window.location.reload() }}
      secondary={{ label: "처음 화면으로", href: "/", hard: true }}
      footnote={
        <>
          {digest && <p>오류 코드 · {digest} (문의할 때 알려 주세요)</p>}
          <button type="button" onClick={again} className="mt-1 min-h-11 px-2 text-accent underline-offset-2 hover:underline">
            다시 시도
          </button>
        </>
      }
    />
  );
}

/**
 * 503. 오프라인: 타이머 없이 기다리다 연결이 돌아오는(online) 순간 한 번 다시 불러온다 — 오프라인 중의 refresh 는 Next 가 문서 이동으로 바꿔
 * 브라우저 오류 페이지로 가 버린다. 온라인인데 네트워크에서 실패: 12초마다 다시 불러오고 세 번 실패하면 멈춘다.
 * 남은 시간은 글자와 막대로 보인다(움직임 줄이기면 막대는 뛰어서 바뀐다). "지금 다시 시도" 는 언제나 누를 수 있다.
 */
function UnavailableScene({ retry, online }: { retry: () => void; online: boolean }) {
  const [shown] = useState(() => onSceneShown(retryLog, Date.now()));
  useEffect(() => {
    Object.assign(retryLog, shown);
  }, [shown]);
  const attempt = useCallback(
    (manual = false) => {
      Object.assign(retryLog, onRetryStart(retryLog, Date.now(), manual));
      retry();
    },
    [retry],
  );
  const auto = online && shown.tries < RETRY_MAX;
  const total = RETRY_EVERY_MS / 1000;
  const [left, setLeft] = useState(total);
  useEffect(() => {
    if (!auto) return;
    const startedAt = Date.now();
    const id = setInterval(() => {
      const s = secondsLeft(startedAt, Date.now());
      setLeft(s);
      if (s > 0) return;
      clearInterval(id);
      // 연결 복구로 시작한 시도가 아직 끝나지 않았으면 겹쳐 보내지 않는다
      if (retryLog.pendingSince === null) attempt();
    }, 250);
    return () => clearInterval(id);
  }, [auto, attempt]);
  useEffect(() => {
    if (online) return;
    const back = () => attempt();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [online, attempt]);
  const again = "풀던 화면은 다시 연결되면 이어서 볼 수 있어요.";
  return (
    <ErrorScene
      kind="503"
      title={online ? "서버가 잠깐 쉬고 있어요" : "인터넷 연결이 끊겼어요"}
      body={!online ? "인터넷이 다시 연결되면 바로 다시 시도할게요." : auto ? `${again} ${left}초 뒤에 다시 연결해 볼게요.` : `${again} 아래 버튼으로 다시 시도해 주세요.`}
      primary={{ label: "지금 다시 시도", onClick: () => attempt(true) }}
      secondary={{ label: "처음 화면으로", href: "/", hard: true }}
      footnote={!online ? undefined : auto ? "세 번 실패하면 자동 시도를 멈춰요" : "자동 시도를 세 번 해서 멈췄어요"}
    >
      {auto && (
        <div aria-hidden="true" className="mb-2 h-2 overflow-hidden rounded bg-(--es-tint) dark:bg-(--es-tint-dark)">
          <div className="h-2 rounded bg-(--es-accent) motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear" style={{ width: `${((total - left) / total) * 100}%` }} />
        </div>
      )}
    </ErrorScene>
  );
}
