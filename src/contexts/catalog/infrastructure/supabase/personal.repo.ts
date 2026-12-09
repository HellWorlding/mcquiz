import type { Db } from "@/shared/db/types";
import { err, ok, type Result } from "@/shared/result";

/**
 * 개인 과목 쓰기 (D-039 · PRD-authoring 11b 조각 3·4 의 DB 함수를 부른다).
 * 반드시 사용자 세션 클라이언트로 만든다 — 소유 확인·상한·중복 검사는 DB 함수가 auth.uid() 로 한다(service_role 은 execute 가 없다).
 * 다른 컨텍스트(authoring)는 catalog/server.ts 의 personalCatalog 로만 쓴다.
 */

export type PersonalItem = {
  prompt: string;
  choices: { text: string; explanation?: string }[];
  /** 1부터 */
  correct: number;
  explanation?: string;
  hint?: string;
  /** 1~4 */
  difficulty: 1 | 2 | 3 | 4;
  tags?: string[];
  format?: "markdown" | "plain";
  parentQuestionId?: string;
};
export type PersonalAddInput = { subjectId: string; setTitle: string; unitPath: string[]; items: PersonalItem[] };
export type PersonalAddResult = { setId: string; inserted: string[]; skipped: { index: number; reason: string; field?: string }[] };

export type PersonalCatalog = {
  ensurePersonalSubject(baseSubjectId: string): Promise<Result<string>>;
  addPersonalQuestions(input: PersonalAddInput): Promise<Result<PersonalAddResult>>;
  deleteUnrecorded(questionIds: string[]): Promise<Result<number>>;
};

/** DB 함수의 p_items 한 건(jsonb). 키는 snake_case, 없는 값은 null 로 보낸다 */
export function toPersonalItemJson(i: PersonalItem) {
  return {
    prompt: i.prompt,
    choices: i.choices.map((c) => ({ text: c.text, explanation: c.explanation ?? null })),
    correct: i.correct,
    explanation: i.explanation ?? null,
    hint: i.hint ?? null,
    difficulty: i.difficulty,
    tags: i.tags ?? null,
    format: i.format ?? null,
    parent_question_id: i.parentQuestionId ?? null,
  };
}

/** DB 함수 반환(jsonb) → 결과. 모양이 다르면 null */
export function fromPersonalAddJson(v: unknown): PersonalAddResult | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { set_id?: unknown; inserted?: unknown; skipped?: unknown };
  if (typeof o.set_id !== "string" || !Array.isArray(o.inserted) || !Array.isArray(o.skipped)) return null;
  return {
    setId: o.set_id,
    inserted: o.inserted.filter((x): x is string => typeof x === "string"),
    skipped: o.skipped.map((s) => {
      const r = s as { index?: unknown; reason?: unknown; field?: unknown };
      return { index: Number(r.index), reason: String(r.reason ?? ""), ...(typeof r.field === "string" ? { field: r.field } : {}) };
    }),
  };
}

const MESSAGES: Record<string, string> = {
  not_signed_in: "로그인이 필요합니다",
  not_owner: "내 개인 과목이 아닙니다",
  subject_not_readable: "읽을 수 없는 과목입니다",
  base_is_personal: "개인 과목에서는 다시 개인 과목을 만들 수 없습니다",
  personal_subject_limit: "개인 과목 상한에 도달했습니다",
  too_many_items: "한 번에 넣을 수 있는 문항 수를 넘었습니다",
  too_large: "문항이 너무 큽니다",
  personal_question_limit: "개인 문항 상한에 도달했습니다",
};
const message = (m: string) => MESSAGES[m] ?? m;

export function personalCatalog(db: Db): PersonalCatalog {
  const s = () => db.schema("catalog");
  return {
    async ensurePersonalSubject(baseSubjectId) {
      const { data, error } = await s().rpc("ensure_personal_subject", { p_base: baseSubjectId });
      if (error) return err(message(error.message));
      return typeof data === "string" ? ok(data) : err("개인 과목을 만들지 못했습니다");
    },
    async addPersonalQuestions(input) {
      const { data, error } = await s().rpc("add_personal_questions", {
        p_subject: input.subjectId,
        p_set_title: input.setTitle,
        p_unit_path: input.unitPath,
        p_items: input.items.map(toPersonalItemJson) as never,
      });
      if (error) return err(message(error.message));
      const r = fromPersonalAddJson(data);
      return r ? ok(r) : err("개인 문항 저장 결과를 읽지 못했습니다");
    },
    async deleteUnrecorded(questionIds) {
      if (questionIds.length === 0) return ok(0);
      const { data, error } = await s().rpc("delete_unrecorded_questions", { p_question_ids: questionIds });
      if (error) return err(message(error.message));
      return ok(Number(data ?? 0));
    },
  };
}
