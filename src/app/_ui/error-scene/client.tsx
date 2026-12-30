"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@/shared/i18n/client";
import { isLang, LANG_COOKIE, type Lang } from "@/shared/i18n/messages";
import { SceneWithArt } from "./scene-with-art";
import { serverErrorScene, unavailableScene } from "./scenes";
import { EMPTY_RETRY_LOG, RETRY_EVERY_MS, RETRY_MAX, isUnavailable, onRetryStart, onSceneShown, secondsLeft } from "./logic";

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

const noSubscribe = () => () => {};

/** 언어 공급자 밖(global-error)에서 쓸 언어: lang 쿠키 → <html lang> → 한국어. 네트워크 없이 문서에서만 읽는다 */
function documentLang(): Lang {
  const cookie = document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`))?.slice(LANG_COOKIE.length + 1);
  if (isLang(cookie)) return cookie;
  const html = document.documentElement.lang;
  return isLang(html) ? html : "ko";
}

/** 서버 HTML 과 어긋나지 않게 붙기 전에는 한국어 */
export function useDocumentLang(): Lang {
  return useSyncExternalStore(noSubscribe, documentLang, () => "ko");
}

/** 시도 기록. 다시 시도가 실패하면 오류 화면이 새로 그려지므로 화면 밖(이 탭)에 둔다 */
const retryLog = { ...EMPTY_RETRY_LOG };

type BoundaryProps = { error: unknown; reset: () => void; retry?: () => void };

/** error.tsx·global-error.tsx 공통: 연결이 끊긴 실패면 503(연결을 기다리거나 자동 재시도), 나머지는 500(새로고침) */
export function BoundaryScene({ error, reset, retry }: BoundaryProps) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const t = useT();
  useEffect(() => {
    console.error(error);
  }, [error]);
  const again = retry ?? reset;
  if (isUnavailable(error, online)) return <UnavailableScene retry={again} online={online} />;
  const digest = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return <SceneWithArt {...serverErrorScene(t, digest, () => window.location.reload(), again)} />;
}

/**
 * 503. 오프라인: 타이머 없이 기다리다 연결이 돌아오는(online) 순간 한 번 다시 불러온다 — 오프라인 중의 refresh 는 Next 가 문서 이동으로 바꿔
 * 브라우저 오류 페이지로 가 버린다. 온라인인데 네트워크에서 실패: 12초마다 다시 불러오고 세 번 실패하면 멈춘다.
 * 남은 시간은 글자와 막대로 보인다(움직임 줄이기면 막대는 뛰어서 바뀐다). "지금 다시 시도" 는 언제나 누를 수 있다.
 */
function UnavailableScene({ retry, online }: { retry: () => void; online: boolean }) {
  const t = useT();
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
  const [left, setLeft] = useState(RETRY_EVERY_MS / 1000);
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
  return <SceneWithArt {...unavailableScene(t, { online, auto, left }, () => attempt(true))} />;
}
