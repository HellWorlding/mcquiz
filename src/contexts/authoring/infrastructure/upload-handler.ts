import { handleUploadRequest } from "./upload-route";

/**
 * 라우트가 쓰는 처리기. 안전 추출(knowledge, 조각 29)과 등록 단계(조각 34)가 연결되기 전까지는
 * 준비 중(503)으로 답한다. 연결되면 이 함수가 세션 사용자·작업 저장소·추출 포트로 UploadIntakeDeps 를 만든다.
 */
export function uploadHandler(req: Request): Promise<Response> {
  return handleUploadRequest(req, null);
}
