/**
 * 검증 모델 응답 스키마 (AU51, 검증 항목 7개). 모델 출력은 신뢰하지 않는 입력이다: 모양·범위만 본다.
 * solvedIndex 는 정답을 가린 채 푼 답(0부터)이며, 선지 수 범위는 판정 쪽(decideVerdict)이 correctIndex 와 비교해 본다.
 */
import { z } from "zod";
import { err, ok, type Result } from "@/shared/result";

export const JUDGE_NOTES_MAX = 500;

const bool = (label: string) => z.boolean({ error: `${label} 은(는) 참/거짓이어야 합니다` });

// 일부러 strict 가 아니다: 모델 출력의 여분 필드는 오류로 막지 않고 버린다(운영상 더 안전).
const judgeSchema = z.object({
  solvedIndex: z.number({ error: "푼 답은 숫자여야 합니다" }).int({ error: "푼 답은 정수여야 합니다" }).min(0, { error: "푼 답은 0 이상이어야 합니다" }).max(4, { error: "푼 답은 4 이하여야 합니다" }),
  uniqueAnswer: bool("정답 유일 여부"),
  distractorsPlausible: bool("오답 그럴듯함"),
  evidenceSupports: z.boolean({ error: "근거 뒷받침 여부는 참/거짓/없음이어야 합니다" }).nullable(),
  difficultyEstimate: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)], { error: "난이도 추정은 1~4 중 하나여야 합니다" }),
  explanationConsistent: bool("해설 일치 여부"),
  passageDependent: z.boolean({ error: "지문 의존 여부는 참/거짓/없음이어야 합니다" }).nullable(),
  notes: z.string({ error: "비고는 문자열이어야 합니다" }).max(JUDGE_NOTES_MAX, { error: `비고가 ${JUDGE_NOTES_MAX}자를 넘습니다` }).optional(),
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
  const lines = r.error.issues.slice(0, 3).map((i) => `${i.message}`);
  const more = r.error.issues.length > 3 ? ` (외 ${r.error.issues.length - 3}건)` : "";
  return err(`검증 응답 형식 오류 — ${lines.join("; ")}${more}`);
}
