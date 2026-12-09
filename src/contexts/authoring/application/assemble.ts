/**
 * 생성 항목 → 변형 문항 조립 (AU10·AU12~AU15). 모델이 아니라 코드가 QuestionDoc 모양을 만든다.
 * catalog 의 문서 출력·파서·검증을 재사용하므로 application 계층에 둔다 (domain 은 다른 컨텍스트를 import 할 수 없다).
 * 선지 해설은 선지 객체에 붙여 둔다 (번호 연결 금지, AU14).
 */
import { parseQuestionDoc, toQuestionDoc, validateQuestions, type QuestionDocItem } from "@/contexts/catalog";
import { err, ok, type Result } from "@/shared/result";
import type { GeneratedItem } from "../domain/generated-item";
import { checkItemSafety, checkMarkdownSafety } from "../domain/markdown-safety";

export type AssembleInput = {
  source: {
    unitPath?: string[];
    subjectName: string;
    parentQuestionId: string;
    /** 지문형일 때 저장된 지문 본문 (인용 블록 표시 전 원문) */
    passage?: string | null;
    /** 지문 라벨 (기본 "A") */
    passageLabel?: string;
  };
  item: GeneratedItem;
  /** 문서 안 문항 번호 */
  number: number;
};

export type AssembledQuestion = QuestionDocItem & {
  parentQuestionId: string;
  evidenceChunkIds: string[];
  conceptKey: string | null;
};

const LABEL = /^[A-Za-z0-9]{1,3}$/;

/** 지문 → 인용 블록 텍스트 (AU12: 한 번 만들어 문항마다 그대로 앞에 붙인다). 라벨 줄 + 지문 줄마다 `> ` */
export function passageBlock(passage: string, label = "A"): Result<string> {
  if (!LABEL.test(label)) return err(`지문 라벨이 올바르지 않습니다: ${label}`);
  const body = passage.replace(/\r\n?/g, "\n").trim();
  if (!body) return err("지문이 비어 있습니다");
  const lines = body.split("\n");
  if (lines.some((l) => /^[\s>]*(메타|힌트)\s*:/.test(l))) return err("지문에 `메타:`·`힌트:` 로 시작하는 줄이 있습니다 (AU13)");
  const safe = checkMarkdownSafety(body);
  if (!safe.ok) return err(`지문: ${safe.message}`);
  return ok([`> **[지문 ${label}]**`, ">", ...lines.map((l) => (l.trim() ? `> ${l}` : ">"))].join("\n"));
}

const clampDifficulty = (d: unknown): 1 | 2 | 3 | 4 => (typeof d === "number" && Number.isFinite(d) ? (Math.min(4, Math.max(1, Math.round(d))) as 1 | 2 | 3 | 4) : 2);
const DIFFICULTY_NAMES = ["easy", "medium", "hard", "very_hard"] as const;

export function assembleVariant(input: AssembleInput): Result<AssembledQuestion> {
  const { source, item, number } = input;
  const safe = checkItemSafety(item);
  if (!safe.ok) return err(`안전 검사 실패(${safe.code}) — ${safe.message}`);

  const label = source.passageLabel ?? "A";
  const tags: string[] = [];
  let prompt = item.prompt.trim();
  if (source.passage != null) {
    const block = passageBlock(source.passage, label);
    if (!block.ok) return block;
    prompt = `${block.data}\n\n${prompt}`;
    tags.push(`지문${label}`);
  }

  const doc: QuestionDocItem = {
    no: number,
    unitPath: source.unitPath?.length ? source.unitPath : null,
    prompt,
    choices: item.choices.map((c) => ({ text: c.text.trim(), explanation: c.explanation?.trim() || null })),
    correct: item.correctIndex + 1,
    explanation: item.explanation?.trim() || null,
    difficulty: DIFFICULTY_NAMES[clampDifficulty(item.difficulty) - 1],
    tags,
    hint: item.hint?.trim() || null,
  };

  const checked = validateQuestions([doc]);
  if (checked.failed.length) return err(`문항 검증 실패 — ${checked.failed[0].reason}`);

  // AU10 왕복: 출력한 문서를 다시 읽으면 문항 1개·오류 0, 선지·정답·해설이 그대로여야 한다
  const text = toQuestionDoc(source.subjectName, [doc]);
  const back = parseQuestionDoc(text);
  if (back.error || back.warnings.length || back.questions.length !== 1) {
    return err(`문서 왕복 실패 — 문항 ${back.questions.length}개, 경고 ${back.warnings.length}건${back.error ? `, 오류: ${back.error}` : back.warnings[0] ? `: ${back.warnings[0]}` : ""}`);
  }
  const q = back.questions[0];
  const same =
    q.correct === doc.correct &&
    q.choices.length === doc.choices.length &&
    q.choices.every((c, i) => c.text === doc.choices[i].text && (c.explanation ?? null) === doc.choices[i].explanation) &&
    q.prompt === doc.prompt &&
    (q.explanation ?? null) === doc.explanation;
  if (!same) return err("문서 왕복 실패 — 다시 읽은 문항이 조립한 문항과 다릅니다 (본문 줄이 구조 표시와 겹침)");

  return ok({ ...doc, parentQuestionId: source.parentQuestionId, evidenceChunkIds: item.evidenceChunkIds ?? [], conceptKey: item.conceptKey ?? null });
}
