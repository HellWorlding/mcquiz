// 메일 링크 전용 implicit flow 클라이언트. PKCE 와 달리 요청한 브라우저의 verifier 쿠키가 필요 없어
// 링크를 다른 기기·메일 앱 브라우저에서 열어도 된다. 세션을 저장하지 않으므로 "메일 보내기" 호출에만 쓴다.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { env } from "@/shared/env";

export function implicitAuthDb() {
  return createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
