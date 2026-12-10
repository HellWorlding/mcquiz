/**
 * 업로드 입구(조각 31) 연결 지점 — 폼이 서버와 닿는 곳은 이 함수 하나뿐이다.
 * POST /api/authoring/upload, multipart/form-data {file, brief(JSON 문자열), requestId},
 * 응답 JSON `{ ok: true, data: { jobId } } | { ok: false, error: <코드>, message }`.
 * 화면은 코드만 쓰고(i18n 으로 번역) 서버 message 는 쓰지 않는다. 413 만 too_large, JSON 아닌 그 밖의 응답은 일반 오류.
 */
export const UPLOAD_ENDPOINT = "/api/authoring/upload";

export type UploadBriefPayload = {
  choiceCount: 4 | 5;
  kind: "concept" | "memorize";
  mix: Record<string, number>;
  count: number;
  unitName: string | null;
  note: string | null;
};
export type UploadSubmitResult = { ok: true; jobId: string } | { ok: false; code: string };

export async function submitUpload(file: File, brief: UploadBriefPayload, requestId: string): Promise<UploadSubmitResult> {
  const body = new FormData();
  body.set("file", file);
  body.set("brief", JSON.stringify(brief));
  body.set("requestId", requestId);
  let res: Response;
  try {
    res = await fetch(UPLOAD_ENDPOINT, { method: "POST", body });
  } catch {
    return { ok: false, code: "network" };
  }
  if (res.status === 413) return { ok: false, code: "too_large" };
  const json: unknown = await res.json().catch(() => null);
  if (json === null || typeof json !== "object" || !("ok" in json)) return { ok: false, code: "generic" };
  const j = json as { ok: unknown; data?: { jobId?: unknown }; error?: unknown };
  if (j.ok === true && typeof j.data?.jobId === "string") return { ok: true, jobId: j.data.jobId };
  return { ok: false, code: typeof j.error === "string" ? j.error : "generic" };
}
