import { describe, expect, it } from "vitest";
import type { QuestionInsert } from "../../application/ports";
import { decodeEnvelope, encodeEnvelope } from "../envelope";
import { importPayload } from "./question.repo";

const q = (prompt: string, patch: Partial<QuestionInsert> = {}): QuestionInsert => ({
  subjectId: "s",
  unitId: "u",
  unitConfidence: 1,
  prompt,
  choices: [1, 2, 3, 4].map((ord) => ({ ord, text: `선지 ${ord}`, explanation: ord === 2 ? "정답 해설" : null })),
  correct: 2,
  explanation: "해설",
  hint: null,
  tags: ["t"],
  points: null,
  topic: "주제",
  difficulty: "hard",
  trapTypes: ["concept_swap"],
  sourceQuote: null,
  sourcePage: 12,
  needsReview: true,
  ...patch,
});

describe("importPayload — catalog.apply_import 봉투 내용", () => {
  it("세트·새 문항(ord)·덮어쓰기(id)를 snake_case 열로, 선지 해설은 선지에 붙여 보낸다", () => {
    const p = importPayload({ subjectId: "s", set: { id: null, title: "세트", sourceFilename: "a.json", createdBy: null }, inserts: [{ ...q("새"), ord: 3 }], updates: [{ id: "q1", q: q("옛", { correct: null }) }] });
    expect(p.subject_id).toBe("s");
    expect(p.set).toEqual({ id: null, title: "세트", source_filename: "a.json", created_by: null });
    expect(p.inserts[0]).toMatchObject({ ord: 3, prompt: "새", unit_id: "u", correct_choices: [2], needs_review: true, trap_types: ["concept_swap"], source_page: 12 });
    expect(p.inserts[0].choices[1]).toEqual({ ord: 2, text: "선지 2", explanation: "정답 해설" });
    expect(p.updates[0]).toMatchObject({ id: "q1", prompt: "옛", correct_choices: [] });
    // 정답은 목록 하나로만 싣는다 (apply_import 는 두 필드를 함께 받으면 거부한다)
    expect(p.inserts[0]).not.toHaveProperty("correct_choice");
    expect(p.updates[0]).not.toHaveProperty("ord");
    expect(decodeEnvelope(encodeEnvelope(p))).toEqual(JSON.parse(JSON.stringify(p)));
  });

  it("C8 format: 지정하면 싣고, 없으면 싣지 않는다 (새 문항은 DB 기본 markdown, 덮어쓰기는 기존 값 유지)", () => {
    const p = importPayload({ subjectId: "s", set: { id: null, title: "세트", sourceFilename: null, createdBy: null }, inserts: [{ ...q("a", { format: "plain" }), ord: 1 }, { ...q("b"), ord: 2 }], updates: [{ id: "q1", q: q("c", { format: "markdown" }) }, { id: "q2", q: q("d") }] });
    expect(p.inserts[0]).toMatchObject({ format: "plain" });
    expect(p.inserts[1]).not.toHaveProperty("format");
    expect(p.updates[0]).toMatchObject({ format: "markdown" });
    expect(p.updates[1]).not.toHaveProperty("format");
  });

  it("C10 keep 열은 싣지 않는다 (apply_import 가 덮어쓰기 때 기존 값 유지), keep 이 아닌 null 은 싣는다 (지운다)", () => {
    const p = importPayload({ subjectId: "s", set: { id: null, title: "세트", sourceFilename: null, createdBy: null }, inserts: [], updates: [{ id: "q1", q: q("c", { keep: ["topic", "trapTypes", "sourcePage"] }) }] });
    expect(p.updates[0]).not.toHaveProperty("topic");
    expect(p.updates[0]).not.toHaveProperty("trap_types");
    expect(p.updates[0]).not.toHaveProperty("source_page");
    expect(p.updates[0]).toHaveProperty("hint", null);
    expect(p.updates[0]).toMatchObject({ tags: ["t"], difficulty: "hard" });
  });
});
