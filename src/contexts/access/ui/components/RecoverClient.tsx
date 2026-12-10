"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { parseAuthHash, recoverDestination } from "@/contexts/access";
import { browserDb } from "@/shared/db/browser";

type Pending = { accessToken: string; refreshToken: string; dest: string; current: string };

/** 메일 링크(implicit flow)가 #access_token=… 해시로 돌아오는 곳. 세션을 쿠키에 심고 해시를 지운 뒤 이동한다. */
export function RecoverClient() {
  const [pending, setPending] = useState<Pending | null>(null);
  const started = useRef(false);

  /** 실패 안내. 로그인돼 있으면 /login 은 proxy 가 / 로 돌리며 쿼리를 지우므로 홈에서 안내한다 */
  async function fail() {
    let loggedIn = false;
    try {
      loggedIn = !!(await browserDb().auth.getUser()).data.user;
    } catch {
      /* 비로그인으로 본다 */
    }
    window.location.replace(loggedIn ? "/?error=link" : "/login?error=link");
  }

  async function apply(p: { accessToken: string; refreshToken: string; dest: string }) {
    try {
      const { error } = await browserDb().auth.setSession({ access_token: p.accessToken, refresh_token: p.refreshToken });
      if (error) await fail();
      else window.location.replace(p.dest);
    } catch {
      // 깨진 토큰은 SDK 가 예외를 던진다
      await fail();
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const parsed = parseAuthHash(window.location.hash);
    const next = new URLSearchParams(window.location.search).get("next");
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (parsed.kind !== "session") {
      void fail();
      return;
    }
    const p = { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken, dest: recoverDestination(parsed.type, next) };
    browserDb()
      .auth.getUser()
      .then(({ data }) => {
        // 이미 다른 계정으로 로그인돼 있으면 덮어쓰기 전에 묻는다
        if (data.user?.email) setPending({ ...p, current: data.user.email });
        else void apply(p);
      });
  }, []);

  if (pending) {
    return (
      <div className="mx-auto mt-10 flex max-w-sm flex-col gap-3 p-6 text-center text-sm">
        <p>지금 {pending.current} 로 로그인돼 있습니다. 링크의 계정으로 바꿀까요?</p>
        <button type="button" className="btn-primary" onClick={() => void apply(pending)}>링크의 계정으로 바꾸기</button>
        <Link className="btn-secondary" href="/">취소</Link>
      </div>
    );
  }
  return <p className="p-6 text-center text-sm text-gray-600">확인 중…</p>;
}
