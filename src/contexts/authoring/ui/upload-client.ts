/**
 * 업로드 입구(조각 31) 연결 지점 — 폼이 서버와 닿는 곳은 이 함수 하나뿐이다.
 * 가정(PRD 대로): POST /api/authoring/upload, multipart/form-data {file, brief(JSON 문자열)},
 * 응답 JSON `{ ok: true, data: { jobId } } | { ok: false, error }` (error 는 사용자에게 보일 문구).
 * 조각 31 이 경로·필드·응답을 다르게 만들면 이 파일만 고친다.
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
export type UploadSubmitResult = { ok: true; jobId: string } | { ok: false; error: string };

export async function submitUpload(file: File, brief: UploadBriefPayload, networkError: string): Promise<UploadSubmitResult> {
  const body = new FormData();
  body.set("file", file);
  body.set("brief", JSON.stringify(brief));
  try {
    const res = await fetch(UPLOAD_ENDPOINT, { method: "POST", body });
    const json: unknown = await res.json().catch(() => null);
    if (json && typeof json === "object" && "ok" in json) {
      const j = json as { ok: boolean; data?: { jobId?: unknown }; error?: unknown };
      if (j.ok && typeof j.data?.jobId === "string") return { ok: true, jobId: j.data.jobId };
      if (!j.ok && typeof j.error === "string") return { ok: false, error: j.error };
    }
    return { ok: false, error: networkError };
  } catch {
    return { ok: false, error: networkError };
  }
}
