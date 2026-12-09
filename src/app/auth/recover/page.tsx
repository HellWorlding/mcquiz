"use client";
import { useEffect } from "react";
import { parseAuthHash, recoverDestination } from "@/contexts/access";
import { browserDb } from "@/shared/db/browser";

/** 메일 링크(implicit flow)가 #access_token=… 해시로 돌아오는 곳. 세션을 쿠키에 심고 해시를 지운 뒤 이동한다. */
export default function RecoverPage() {
  useEffect(() => {
    const parsed = parseAuthHash(window.location.hash);
    const next = new URLSearchParams(window.location.search).get("next");
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (parsed.kind !== "session") {
      window.location.replace("/login?error=link");
      return;
    }
    browserDb()
      .auth.setSession({ access_token: parsed.accessToken, refresh_token: parsed.refreshToken })
      .then(({ error }) => window.location.replace(error ? "/login?error=link" : recoverDestination(parsed.type, next)));
  }, []);
  return <p className="p-6 text-center text-sm text-gray-600">확인 중…</p>;
}
