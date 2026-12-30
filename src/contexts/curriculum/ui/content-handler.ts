import { exportContent, importContent, type ContentFormat, type ContentKind, type ImportMode } from "../application/content";
import type { ContentDeps } from "../application/ports";
import { CONTENT_DOC_MAX_BYTES } from "../domain/content-doc";
import { printHref } from "../domain/address";

/**
 * /api/v2/content/import · export 의 처리기 (순수 — deps 를 만드는 일은 content-route.ts).
 * 응답은 항상 JSON. 로그인 없음 401, 권한 없음 403, 문서·인자 오류 400, 본문이 너무 큼 413.
 * 권한은 세 겹이다: use case 의 canEdit → 반입 함수(auth.uid 로 편집 권한 재확인) → 표의 RLS.
 */
export type ContentHandlerOptions = {
  getDeps: () => Promise<ContentDeps>;
  /** 과목 화면 경로 (키워드 주소, catalog subjectAppPath — MCP export_content 와 같은 모양). 없으면 옛 id 경로 */
  subjectPath?: (mode: "roadmap" | "summary", subjectId: string) => Promise<string>;
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const fail = (r: { error: string; code?: "forbidden" | "conflict" }): Response => json(r.code === "forbidden" ? 403 : r.code === "conflict" ? 409 : 400, { ok: false, error: r.error });

/** 요청 본문 상한: 문서 200KB + JSON 이스케이프 여유 */
export const IMPORT_BODY_MAX_BYTES = CONTENT_DOC_MAX_BYTES * 3;

export function makeContentHandlers(opts: ContentHandlerOptions) {
  async function importHandler(req: Request): Promise<Response> {
    const deps = await opts.getDeps();
    if (!deps.user) return json(401, { ok: false, error: "로그인이 필요합니다." });
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > IMPORT_BODY_MAX_BYTES) return json(413, { ok: false, error: "요청이 너무 큽니다. 문서는 한 편 200KB 까지입니다." });
    const text = await req.text();
    if (new TextEncoder().encode(text).length > IMPORT_BODY_MAX_BYTES) return json(413, { ok: false, error: "요청이 너무 큽니다. 문서는 한 편 200KB 까지입니다." });
    let body: Record<string, unknown>;
    try {
      const raw = JSON.parse(text) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("객체가 아님");
      body = raw as Record<string, unknown>;
    } catch {
      return json(400, { ok: false, error: "요청 본문은 JSON 객체여야 합니다 ({kind, mode, content, subject_id?})." });
    }
    const content = body.content;
    const r = await importContent(deps, {
      kind: body.kind as ContentKind,
      mode: body.mode as ImportMode,
      ...(typeof content === "string" ? { text: content } : { content }),
      subjectId: typeof body.subject_id === "string" ? body.subject_id : null,
    });
    return r.ok ? json(200, { ok: true, report: r.data }) : fail(r);
  }

  async function exportHandler(req: Request): Promise<Response> {
    const deps = await opts.getDeps();
    if (!deps.user) return json(401, { ok: false, error: "로그인이 필요합니다." });
    const q = new URL(req.url).searchParams;
    const r = await exportContent(deps, {
      kind: (q.get("kind") ?? "") as ContentKind,
      subjectId: q.get("subject_id") ?? "",
      format: (q.get("format") ?? "md") as ContentFormat,
    });
    // print_url: 브라우저에서 열어 "PDF 로 저장" 할 인쇄 화면 (앱 안 경로, 읽기 권한은 화면이 다시 확인)
    if (!r.ok) return fail(r);
    const mode = r.data.kind === "lesson" ? "roadmap" : "summary";
    const subjectPath = await (opts.subjectPath ?? (async (m, id) => `/learn/${m}/${encodeURIComponent(id)}`))(mode, r.data.subjectId);
    return json(200, { ok: true, ...r.data, print_url: printHref(subjectPath) });
  }

  return { importHandler, exportHandler };
}
