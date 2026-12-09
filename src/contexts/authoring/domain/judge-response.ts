/**
 * 검증 모델 응답 스키마 (AU51, 검증 항목 7개). 모델 출력은 신뢰하지 않는 입력이다: 모양·범위만 본다.
 * solvedIndex 는 정답을 가린 채 푼 답(0부터)이며, 선지 수 범위는 판정 쪽(decideVerdict)이 correctIndex 와 비교해 본다.
 */
import { z } from "zod";
import { err, ok, type Result } from "@/shared/result";

export const JUDGE_NOTES_MAX = 500;

const bool = (label: string) => z.boolean({ error: `${label} 은(는) true/false 여야 합니다` });

const judgeSchema = z.object({
  solvedIndex: z.number({ error: "solvedIndex 는 숫자여야 합니다" }).int({ error: "solvedIndex 는 정수여야 합니다" }).min(0, { error: "solvedIndex 는 0 이상이어야 합니다" }).max(4, { error: "solvedIndex 는 4 이하여야 합니다" }),
  uniqueAnswer: bool("uniqueAnswer"),
  distractorsPlausible: bool("distractorsPlausible"),
  evidenceSupports: z.boolean({ error: "evidenceSupports 는 true/false/null 이어야 합니다" }).nullable(),
  difficultyEstimate: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)], { error: "difficultyEstimate 는 1~4 중 하나여야 합니다" }),
  explanationConsistent: bool("explanationConsistent"),
  passageDependent: z.boolean({ error: "passageDependent 는 true/false/null 이어야 합니다" }).nullable(),
  notes: z.string({ error: "notes 는 문자열이어야 합니다" }).max(JUDGE_NOTES_MAX, { error: `notes 가 ${JUDGE_NOTES_MAX}자를 넘습니다` }).optional(),
});

export type JudgeResponse = {
  solvedIndex: number;
  uniqueAnswer: boolean;
  distractorsPlausible: boolean;
  /** 근거가 없으면 null */
  evidenceSupports: boolean | null;
  difficultyEstimate: 1 | 2 | 3 | 4;
  explanationConsistent: boolean;
  /** 지문형이 아니면 null */
  passageDependent: boolean | null;
  notes?: string;
};

export function parseJudgeResponse(json: unknown): Result<JudgeResponse> {
  const r = judgeSchema.safeParse(json);
  if (r.success) return ok(r.data as JudgeResponse);
  const lines = r.error.issues.slice(0, 3).map((i) => `${i.path.map(String).join(".") || "(최상위)"}: ${i.message}`);
  const more = r.error.issues.length > 3 ? ` (외 ${r.error.issues.length - 3}건)` : "";
  return err(`검증 응답 형식 오류 — ${lines.join("; ")}${more}`);
}
