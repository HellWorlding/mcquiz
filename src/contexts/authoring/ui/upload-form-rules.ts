import type { MsgKey } from "@/shared/i18n/messages";

/** 업로드 폼의 순수 분기 (표시·즉시 안내용). 한도·상한의 최종 판단은 서버(업로드 입구)가 한다. */
export type UploadFormInfo = {
  /** 키가 있고 기능이 켜져 있을 때만 true (UG24). false 면 화면을 그리지 않는다 */
  enabled: boolean;
  /** 표시·사전 점검용 바이트 상한 (knowledge UPLOAD_LIMITS 값을 그대로) */
  maxBytes: number;
  /** 소문자 확장자(점 없이) — 선택창 안내용 */
  extensions: string[];
  /** 문항 1개당 어림 비용(USD). 단가 설정이 없으면 null → 어림 비용 줄을 숨긴다 */
  perQuestionUsd: number | null;
};

export type FileProbe = { name: string; size: number };
export type FileProblem = "empty" | "too_large" | "unsupported";

const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
};

/** 파일을 고른 즉시의 사전 점검. 문제가 없으면 null, 있으면 오류 코드(문구는 i18n) */
export function checkFile(file: FileProbe | null, info: Pick<UploadFormInfo, "maxBytes" | "extensions">): FileProblem | null {
  if (!file) return null;
  if (file.size === 0) return "empty";
  if (file.size > info.maxBytes) return "too_large";
  if (!info.extensions.includes(extOf(file.name))) return "unsupported";
  return null;
}

/** 어림 비용(표시용): 문항 수 × 1문항 어림. 단가 없음·잘못된 수는 null */
export function displayEstimate(perQuestionUsd: number | null, count: number): number | null {
  if (perQuestionUsd === null || !Number.isInteger(count) || count < 1) return null;
  return Math.round(perQuestionUsd * count * 100) / 100;
}

const KNOWN_CODES = [
  "too_large", "empty", "unsupported", "too_many_pages", "too_many_chars", "invalid_input", "extract_failed", "guest", "bad_request",
  "forbidden", "in_progress", "busy", "concurrent", "daily_cap", "user_cap", "global_cap", "breaker", "unavailable", "internal", "network",
  "choice_count", "kind", "mix", "count", "unit_name", "unit_type", "note_length", "note_type", "control_chars", "delimiter",
] as const;
const CODE_ALIAS: Record<string, string> = { extension_mismatch: "unsupported" };

/** 서버·폼의 오류 코드 → i18n 키. 모르는 코드는 일반 문구 (서버가 준 message 는 쓰지 않는다) */
export function errorKey(code: string): MsgKey {
  const c = CODE_ALIAS[code] ?? code;
  return (KNOWN_CODES as readonly string[]).includes(c) ? (`authoring.upload.err.${c}` as MsgKey) : "authoring.upload.err.generic";
}

export const DIFFICULTY_PRESETS = {
  easy: { 1: 30, 2: 70 },
  basic: { 2: 70, 3: 30 },
  hard: { 2: 30, 3: 50, 4: 20 },
} as const;
export type DifficultyPreset = keyof typeof DIFFICULTY_PRESETS;
