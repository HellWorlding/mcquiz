import type { Result } from "@/shared/result";
import type { AuthoringBrief } from "../domain/brief";
import type { AuthoringFailure } from "../domain/failure";
import { failure } from "../domain/failure";
import type { AdmissionCode } from "../domain/limits";
import type { AdmitInput, AuthoringModels, JobRepo } from "./ports";

/**
 * 업로드 처리 use case (조각 31). 입구(요청 읽기·상한)는 infrastructure/upload-route.ts 가 하고,
 * 여기서는 한도 선확인(접수) → 추출 → 다음 단계 인계만 한다. 원본 바이트는 메모리에서만 다루고 어디에도 쓰지 않는다(UG12).
 */

export type ExtractedText = { text: string; pages?: number };

/**
 * knowledge 의 안전 추출(조각 29, safeExtract)을 감싸는 포트. 실패 error 는 knowledge 의 UploadRejectCode 문자열(too_large·unsupported 등)이다.
 * 어댑터는 파일 이름·본문을 로그에 남기지 않는다.
 */
export interface SafeExtractPort {
  extract(input: { bytes: Uint8Array; filename: string }): Promise<Result<ExtractedText>>;
}

/** 추출된 텍스트를 다음 단계(정제·마스킹·등록, 조각 34)로 넘긴다. 원본이 아니라 텍스트만 받는다 */
export interface ExtractedTextSink {
  accept(input: { jobId: string; owner: string; extracted: ExtractedText }): Promise<Result<void>>;
}

export type UploadIntakeDeps = {
  user: { id: string } | null;
  models: AuthoringModels;
  jobs: Pick<JobRepo, "admit" | "start" | "finish">;
  extractor: SafeExtractPort;
  sink: ExtractedTextSink;
  /** 접수에 쓰는 예약 금액(USD). 추출 자체는 무료이고 이후 단계 비용의 어림이다 */
  reserve: { estimatedUsd: number; maxUsd: number };
  promptVersion: string;
};

export type UploadIntakeCode = AdmissionCode | "guest" | "bad_request" | "in_progress" | "extract_failed" | "internal";
/** extract_failed 일 때 code 대신 추출기의 거부 코드가 error 로 나간다(handler) — rejectCode */
export type UploadIntakeFailure = AuthoringFailure<UploadIntakeCode> & { rejectCode?: string };
export type UploadIntakeResult = { ok: true; data: { jobId: string; pages?: number; chars: number } } | UploadIntakeFailure;

const fail = (code: UploadIntakeCode, error: string): UploadIntakeFailure => failure(code, error);

export async function intakeUpload(
  deps: UploadIntakeDeps,
  input: { requestId: string; filename: string; bytes: Uint8Array; brief: AuthoringBrief },
): Promise<UploadIntakeResult> {
  const user = deps.user;
  if (!user) return fail("guest", "로그인이 필요해요");
  const requestId = input.requestId.trim();
  if (!requestId || requestId.length > 100) return fail("bad_request", "요청 번호가 올바르지 않아요");

  // 한도 선확인 (UG20): 거부되면 추출을 시작하지 않는다
  const admit: AdmitInput = {
    owner: user.id,
    kind: "upload",
    idempotencyKey: `upload:${requestId}`,
    params: { step: "intake", brief: input.brief }, // 파일 이름·크기·내용은 넣지 않는다
    genModel: deps.models.generate,
    judgeModel: deps.models.judge,
    promptVersion: deps.promptVersion,
    estimatedUsd: deps.reserve.estimatedUsd,
    maxUsd: deps.reserve.maxUsd,
  };
  const admitted = await deps.jobs.admit(admit);
  if (!admitted.ok) return admitted;
  if (admitted.data.reused) return fail("in_progress", "같은 요청을 이미 처리했어요. 작업 목록에서 확인해 주세요");
  const jobId = admitted.data.jobId;

  const giveUp = async (code: string) => {
    try { await deps.jobs.finish(user.id, jobId, "failed", code); } catch { /* 마감 실패는 임대 정리(조각 32)가 맡는다 */ }
  };

  try {
    const started = await deps.jobs.start(user.id, jobId);
    if (!started.ok) { await giveUp("internal"); return fail("internal", "작업을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요"); }

    const extracted = await deps.extractor.extract({ bytes: input.bytes, filename: input.filename });
    if (!extracted.ok) { await giveUp("extract_failed"); return { ...fail("extract_failed", extracted.error), rejectCode: extracted.error }; }

    const handed = await deps.sink.accept({ jobId, owner: user.id, extracted: extracted.data });
    if (!handed.ok) { await giveUp("internal"); return fail("internal", "파일을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요"); }
    return { ok: true, data: { jobId, pages: extracted.data.pages, chars: extracted.data.text.length } };
  } catch {
    await giveUp("internal");
    return fail("internal", "파일을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요");
  }
}
