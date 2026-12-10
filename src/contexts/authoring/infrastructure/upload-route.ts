import { UPLOAD_LIMITS, UPLOAD_REJECT_MESSAGE } from "@/contexts/knowledge";
import { validateBrief, type BriefInput } from "../domain/brief";
import { bodyCeiling, parseContentLength } from "../domain/upload-limits";
import { intakeUpload, type UploadIntakeDeps } from "../application/upload-intake";

/**
 * 업로드 라우트 처리기 (조각 31). 순서: 로그인 → content-length 선거름 → 스트리밍 상한 → 한도 선확인 → 메모리 처리 → 즉시 해제.
 * 파일·임시 파일을 만들지 않고, 파일 이름·본문을 로그에 남기지 않는다(UG12). 상한을 넘으면 어떤 처리도 시작하지 않는다(UG11).
 * deps 가 null 이면(안전 추출이 아직 연결되지 않음) 503.
 */

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
/** 응답: {ok:false, error:<코드>, message:<사용자 문구>}. 코드는 knowledge UPLOAD_REJECT_MESSAGE·한도 코드와 같은 문자열 */
const bad = (status: number, code: string, message: string) => json(status, { ok: false, error: code, message });
const TOO_BIG = UPLOAD_REJECT_MESSAGE.too_large;

const STATUS: Record<string, number> = {
  guest: 401, bad_request: 400, in_progress: 409, extract_failed: 422, internal: 500,
  breaker: 503, global_cap: 429, user_cap: 429, daily_cap: 429, concurrent: 429, invalid_input: 400,
};

/** 본문을 읽되 상한을 넘으면 즉시 멈춘다. 넘으면 null */
async function readLimited(body: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel().catch(() => undefined); return null; }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; p.fill(0); }
  return out;
}

/** 같은 사이트에서 온 요청인가: Origin 이 있으면 Host 와 같아야 하고, Sec-Fetch-Site 가 있으면 same-origin 이어야 한다 */
function sameSite(req: Request): boolean {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin !== null) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    try { if (!host || new URL(origin).host !== host) return false; } catch { return false; }
  }
  return true;
}

/** 이 인스턴스에서 본문을 읽고 있는 사용자. 본문(최대 ~4MB)을 겹쳐 읽지 않게 하는 1차 가드다. 계정 전체의 동시 1개는 admit 의 concurrent 가 맡는다 */
const active = new Set<string>();

const EXTRACT_FAILED_MESSAGE = "파일에서 글을 읽지 못했어요. 다른 파일로 시도해 주세요";
const INTERNAL_MESSAGE = "파일을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요";

export async function handleUploadRequest(req: Request, deps: UploadIntakeDeps | null): Promise<Response> {
  if (!deps) return bad(503, "unavailable", "파일로 만들기는 아직 준비 중이에요");
  const userId = deps.user?.id;
  if (!userId) return bad(401, "guest", "로그인이 필요해요");
  if (!sameSite(req)) return bad(403, "forbidden", "요청을 확인할 수 없어요");
  if (active.has(userId)) return bad(429, "busy", "이미 파일을 올리는 중이에요. 끝난 뒤에 다시 시도해 주세요");
  active.add(userId);
  try {
    return await process(req, deps);
  } finally {
    active.delete(userId);
  }
}

async function process(req: Request, deps: UploadIntakeDeps): Promise<Response> {

  const contentType = req.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) return bad(415, "bad_request", "파일을 양식으로 올려 주세요");

  // 1. content-length 선거름: 선언이 상한을 넘으면 본문을 읽지 않는다
  const ceiling = bodyCeiling(UPLOAD_LIMITS.maxBytes);
  const declared = parseContentLength(req.headers.get("content-length"));
  if (declared.kind === "invalid") return bad(400, "bad_request", "요청이 올바르지 않아요");
  if (declared.kind === "ok" && declared.bytes > ceiling) return bad(413, "too_large", TOO_BIG);
  if (!req.body) return bad(400, "bad_request", "파일이 없어요");

  // 2. 스트리밍 상한: 선언이 없거나 거짓이어도 읽는 중에 끊는다
  const bytes = await readLimited(req.body, ceiling).catch(() => "failed" as const);
  if (bytes === "failed") return bad(400, "bad_request", "파일을 읽지 못했어요. 다시 시도해 주세요");
  if (bytes === null) return bad(413, "too_large", TOO_BIG);

  let file: Uint8Array | null = null;
  try {
    // 멀티파트를 메모리에서 푼다 (파일 시스템 사용 없음)
    const form = await new Response(bytes as BlobPart, { headers: { "content-type": contentType } }).formData().catch(() => null);
    const part = form?.get("file");
    const rawBrief = form?.get("brief");
    if (!form || !(part instanceof File) || typeof rawBrief !== "string") return bad(400, "invalid_input", UPLOAD_REJECT_MESSAGE.invalid_input);
    const given = form.get("requestId");
    const requestId = typeof given === "string" && given.trim() ? given : crypto.randomUUID();
    let briefInput: BriefInput;
    try { briefInput = JSON.parse(rawBrief) as BriefInput; } catch { return bad(400, "bad_request", "만들 방식을 확인할 수 없어요"); }
    if (briefInput === null || typeof briefInput !== "object" || Array.isArray(briefInput)) return bad(400, "bad_request", "만들 방식을 확인할 수 없어요");
    const brief = validateBrief(briefInput);
    if (!brief.ok) return bad(400, brief.code, brief.error);
    if (part.size > UPLOAD_LIMITS.maxBytes) return bad(413, "too_large", TOO_BIG);
    if (part.size === 0) return bad(400, "empty", UPLOAD_REJECT_MESSAGE.empty);
    file = new Uint8Array(await part.arrayBuffer());

    // 3. 한도 선확인 → 4. 메모리 처리
    const res = await intakeUpload(deps, { requestId, filename: part.name, bytes: file, brief: brief.data });
    if (!res.ok) {
      // 응답에는 코드→고정 문구만 내보낸다. 추출기·내부 오류 문장은 그대로 쓰지 않는다
      if (res.code === "extract_failed") {
        const known = res.rejectCode !== undefined && Object.hasOwn(UPLOAD_REJECT_MESSAGE, res.rejectCode);
        return bad(422, known ? res.rejectCode! : "extract_failed", known ? UPLOAD_REJECT_MESSAGE[res.rejectCode as keyof typeof UPLOAD_REJECT_MESSAGE] : EXTRACT_FAILED_MESSAGE);
      }
      if (res.code === "internal") return bad(500, "internal", INTERNAL_MESSAGE);
      return bad(STATUS[res.code] ?? 500, res.code, res.error);
    }
    return json(200, { ok: true, data: { jobId: res.data.jobId } });
  } catch {
    return bad(500, "internal", INTERNAL_MESSAGE);
  } finally {
    // 5. 즉시 해제: 원본 바이트를 지우고 참조를 놓는다
    bytes.fill(0);
    file?.fill(0);
    file = null;
  }
}
