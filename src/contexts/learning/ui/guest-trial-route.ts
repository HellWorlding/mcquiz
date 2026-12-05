import { GUEST_TRIAL_COOKIE, trialCookieValue } from "../domain/guest";

/** 체험 쿠키 수명: 36시간 (날짜 키가 바뀌면 isTrialUsed 가 알아서 무시한다) */
const TRIAL_MAX_AGE = 60 * 60 * 36;
/** 본문 상한. {quizKey:"…32자"} 는 50바이트 안쪽 */
const BODY_MAX_BYTES = 1024;

/** 본문을 바이트 단위로 세며 읽고, 상한을 넘으면 읽기를 끊고 null (전체를 버퍼링한 뒤 재는 req.text() 대신) */
async function readBodyCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.byteLength; }
  return new TextDecoder().decode(buf);
}

/**
 * POST /api/guest-trial {quizKey} → 체험 쿠키(httpOnly) "날짜:퀴즈키" (D-009).
 * 서버 액션 대신 라우트인 이유: 서버 액션에서 쿠키를 바꾸면 Next 가 지금 화면을 다시 조립해 풀이 상태가 흔들린다 (T-081).
 * 다른 사이트에서 보낸 요청(sec-fetch-site: cross-site 등)은 받지 않는다 — 서버 액션의 출처 검사와 같은 몫.
 */
export function makeGuestTrialHandler(now: () => Date = () => new Date()) {
  return async function handleGuestTrial(req: Request): Promise<Response> {
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") return new Response(null, { status: 403 });
    // sec-fetch-site 를 안 보내는 옛 브라우저용: Origin 이 있으면 요청 호스트와 같아야 하고, 본문은 JSON 이어야 한다 (text/plain 폼 POST 차단)
    const origin = req.headers.get("origin");
    if (origin) {
      const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
      let originHost: string | null = null;
      try { originHost = new URL(origin).host; } catch { originHost = null; }
      if (!originHost || originHost !== host) return new Response(null, { status: 403 });
    }
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return new Response(null, { status: 415 });
    const declared = Number(req.headers.get("content-length") ?? 0); // 미리 알려 온 크기는 읽기 전에 거른다
    if (declared > BODY_MAX_BYTES) return new Response(null, { status: 413 });
    const raw = await readBodyCapped(req, BODY_MAX_BYTES);
    if (raw === null) return new Response(null, { status: 413 });
    let quizKey: unknown;
    try {
      quizKey = (JSON.parse(raw) as { quizKey?: unknown } | null)?.quizKey;
    } catch {
      return new Response(null, { status: 400 });
    }
    if (typeof quizKey !== "string" || !/^[a-z0-9]{1,32}$/.test(quizKey)) return new Response(null, { status: 400 });
    const res = new Response(null, { status: 204 });
    // 옛 서버 액션(cookies().set)과 같은 속성
    const cookie = `${GUEST_TRIAL_COOKIE}=${encodeURIComponent(trialCookieValue(now(), quizKey))}; Path=/; Max-Age=${TRIAL_MAX_AGE}; SameSite=Lax; HttpOnly`;
    res.headers.append("set-cookie", cookie);
    return res;
  };
}

export const handleGuestTrialRequest = makeGuestTrialHandler();
