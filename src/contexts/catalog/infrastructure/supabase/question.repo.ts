import type { Db, Update } from "@/shared/db/types";
import { allRows } from "@/shared/paginate";
import type { ImportWrite, QuestionBodies, QuestionInsert, QuestionRepo } from "../../application/ports";
import type { OptionalField } from "../../domain/import/types";
import { encodeEnvelope } from "../envelope";
import { check, toChoice, toChoicesAndCorrect, toQuestion } from "./mappers";

/** 선택 열 → 봉투의 열 이름 */
const COLUMN: Record<OptionalField, string> = {
  hint: "hint", topic: "topic", tags: "tags", trapTypes: "trap_types", sourceQuote: "source_quote", sourcePage: "source_page", points: "points", difficulty: "difficulty",
};

/** 문항 한 행. keep 열은 싣지 않는다 → apply_import 가 덮어쓰기 때 기존 값을 유지한다 (C10) */
const row = (q: QuestionInsert): Partial<ReturnType<typeof fullRow>> & Pick<ReturnType<typeof fullRow>, "prompt" | "choices"> => {
  const r: Record<string, unknown> = fullRow(q);
  for (const f of q.keep ?? []) delete r[COLUMN[f]];
  return r as ReturnType<typeof fullRow>;
};

/** 문항 한 행 (catalog.apply_import 봉투 안의 모양 — snake_case 열 이름) */
const fullRow = (q: QuestionInsert) => ({
  unit_id: q.unitId,
  unit_confidence: q.unitConfidence,
  prompt: q.prompt,
  // 정답은 ord 목록으로 보낸다 (복수 정답, format-multi-answer §B). 빈 목록 = 정답 없음 → needs_review
  correct_choices: q.correct == null ? [] : [q.correct],
  explanation: q.explanation,
  hint: q.hint,
  tags: q.tags,
  points: q.points,
  topic: q.topic,
  difficulty: q.difficulty,
  trap_types: q.trapTypes,
  source_quote: q.sourceQuote,
  source_page: q.sourcePage,
  needs_review: q.needsReview,
  // 없으면 싣지 않는다: 새 문항은 DB 기본값 markdown, 덮어쓰기는 기존 값 유지 (C8)
  ...(q.format ? { format: q.format } : {}),
  choices: q.choices.map((c) => ({ ord: c.ord, text: c.text, explanation: c.explanation })),
});

/** 반입 계획 → 봉투 내용 (DB 함수가 받는 모양) */
export function importPayload(w: ImportWrite) {
  return {
    subject_id: w.subjectId,
    set: { id: w.set.id, title: w.set.title, source_filename: w.set.sourceFilename, created_by: w.set.createdBy },
    inserts: w.inserts.map((q) => ({ ...row(q), ord: q.ord })),
    updates: w.updates.map((u) => ({ id: u.id, ...row(u.q) })),
  };
}

/** 개념 확인 문항(kind = check)은 includeCheck 일 때만 넣는다 */
const kinds = <Q extends { eq(column: "kind", value: string): Q }>(q: Q, includeCheck: boolean): Q => (includeCheck ? q : q.eq("kind", "normal"));

export function questionRepo(db: Db): QuestionRepo {
  const t = () => db.schema("catalog").from("questions");
  const choices = () => db.schema("catalog").from("choices");
  return {
    async byIds(ids) {
      if (ids.length === 0) return [];
      // 선지(정답 표시 is_correct 포함)를 끼워 읽는 한 번의 조회 — 정답을 문항마다 따로 읽지 않는다 (MA18, §7-1)
      const { data, error } = await t().select("*, choices(*)").in("id", ids);
      if (error) throw new Error(error.message);
      return (data ?? []).map(toQuestion);
    },
    async printRowsByIds(ids) {
      if (ids.length === 0) return [];
      const { data, error } = await t().select("id, unit_id, prompt, format, explanation, choices(ord, text, explanation, is_correct)").in("id", ids);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({
        id: r.id,
        unitId: r.unit_id,
        prompt: r.prompt,
        format: r.format === "plain" ? ("plain" as const) : ("markdown" as const),
        ...toChoicesAndCorrect(r.choices),
        explanation: r.explanation,
      }));
    },
    async idsBySet(setId) {
      // 같은 ord 는 id 순으로 고정 — 응시 시험지 번호(ME9)가 이 순서를 따른다. 오류를 "빈 세트" 로 보지 않는다
      // 1000행 상한을 넘는 세트도 끝까지(오류는 allRows 가 throw)
      const rows = await allRows<{ id: string }>((f, to) => t().select("id").eq("set_id", setId).order("ord").order("id").range(f, to));
      return rows.map((r) => r.id);
    },
    async idsInUnits(subjectId, unitIds, includeCheck = false) {
      const rows = await allRows<{ id: string; unit_id: string | null }>((f, to) =>
        kinds(t().select("id, unit_id").eq("subject_id", subjectId).in("unit_id", unitIds), includeCheck).order("set_id").order("ord").order("id").range(f, to),
      );
      return rows.map((r) => ({ id: r.id, unitId: r.unit_id }));
    },
    async idsInSubject(subjectId, includeCheck = false) {
      const rows = await allRows<{ id: string }>((f, to) => kinds(t().select("id").eq("subject_id", subjectId), includeCheck).order("set_id").order("ord").order("id").range(f, to));
      return rows.map((r) => r.id);
    },
    async idsInLesson(lessonId) {
      const rows = await allRows<{ id: string }>((f, to) => t().select("id").eq("lesson_id", lessonId).eq("kind", "check").order("ord").order("id").range(f, to));
      return rows.map((r) => r.id);
    },
    async search(subjectId, text, limit, includeCheck = false) {
      const pat = `%${text.replace(/[%_]/g, (m) => `\\${m}`)}%`;
      const { data, error } = await kinds(t().select("id, unit_id, ord, prompt, topic").eq("subject_id", subjectId), includeCheck).or(`prompt.ilike.${pat},explanation.ilike.${pat}`).limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map((q) => ({ id: q.id, unitId: q.unit_id, ord: q.ord, prompt: q.prompt, topic: q.topic }));
    },
    async findByPrompts(subjectId, prompts) {
      if (prompts.length === 0) return [];
      // 질문문을 URL(?prompt=in.(…))에 싣지 않는다: 긴 본문은 "URI too long", SQL 문장은 WAF 에 막힌다 (D-020).
      // 과목의 (id, 단원, 질문문)을 쪽 단위로 읽어 여기서 정확히 같은 질문문만 고른다 — 예전 in() 과 같은 결과.
      // 조회 실패를 "기존 문항 없음" 으로 보면 전부 새 문항으로 저장돼 중복이 생긴다 → throw 해 반입을 멈춘다
      const wanted = new Set(prompts);
      const out: { id: string; unitId: string | null; prompt: string }[] = [];
      // id 키셋 페이지: OFFSET 방식은 읽는 중 삭제가 일어나면 행을 건너뛸 수 있다 (CodeRabbit)
      const page = 1000;
      let lastId: string | null = null;
      for (;;) {
        let q = t().select("id, unit_id, prompt").eq("subject_id", subjectId).eq("kind", "normal").order("id").limit(page);
        if (lastId) q = q.gt("id", lastId);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        for (const r of data ?? []) if (wanted.has(r.prompt)) out.push({ id: r.id, unitId: r.unit_id, prompt: r.prompt });
        if (!data || data.length < page) break;
        lastId = data[data.length - 1].id;
      }
      return out;
    },
    async findBySets(setIds) {
      if (setIds.length === 0) return [];
      const { data, error } = await t().select("id, unit_id, ord").in("set_id", setIds);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ id: r.id, unitId: r.unit_id, ord: r.ord }));
    },
    async sampleOf(subjectId) {
      const { data } = await t().select("*, choices(*)").eq("subject_id", subjectId).eq("kind", "normal").limit(1).maybeSingle();
      return data ? toQuestion(data) : null;
    },
    async update(id, patch) {
      const p: Update<"catalog", "questions"> = {};
      if (patch.prompt !== undefined) p.prompt = patch.prompt;
      if (patch.unitId !== undefined) p.unit_id = patch.unitId;
      if (patch.unitConfidence !== undefined) p.unit_confidence = patch.unitConfidence;
      if (patch.correctChoice !== undefined) p.correct_choice = patch.correctChoice;
      if (patch.needsReview !== undefined) p.needs_review = patch.needsReview;
      if (patch.explanation !== undefined) p.explanation = patch.explanation;
      if (patch.hint !== undefined) p.hint = patch.hint;
      if (patch.tags !== undefined) p.tags = patch.tags;
      if (patch.format !== undefined) p.format = patch.format;
      check(await t().update(p).eq("id", id));
    },
    async updateChoice(questionId, ord, patch) {
      const p: Update<"catalog", "choices"> = {};
      if (patch.text !== undefined) p.text = patch.text;
      if (patch.explanation !== undefined) p.explanation = patch.explanation;
      check(await choices().update(p).eq("question_id", questionId).eq("ord", ord));
    },
    async delete(id) {
      check(await t().delete().eq("id", id));
    },
    async listBodies(subjectId) {
      // id 키셋으로 쪽 단위로 끝까지 읽는다 (OFFSET 은 읽는 도중 행이 바뀌면 건너뛰거나 겹친다). 출력 순서는 점검이 정렬한다.
      // 조회 실패를 "문항 없음" 으로 보면 점검이 깨끗하다고 잘못 보고하므로 throw
      const out: QuestionBodies[] = [];
      const page = 500;
      let last: string | null = null;
      for (;;) {
        let q = t().select("id, subject_id, set_id, ord, format, prompt, explanation, hint, choices(ord, text, explanation, is_correct)");
        if (subjectId) q = q.eq("subject_id", subjectId);
        if (last) q = q.gt("id", last);
        const { data, error } = await q.order("id").limit(page);
        if (error) throw new Error(error.message);
        for (const r of data ?? [])
          out.push({
            id: r.id,
            subjectId: r.subject_id,
            setId: r.set_id,
            ord: r.ord,
            format: r.format === "plain" ? "plain" : "markdown",
            prompt: r.prompt,
            explanation: r.explanation,
            hint: r.hint,
            choices: [...(r.choices ?? [])].sort((a, b) => a.ord - b.ord).map(toChoice),
          });
        if (!data || data.length < page) break;
        last = data[data.length - 1].id;
      }
      return out;
    },
    async applyImport(w) {
      // 본문(SQL 문장·HTML)이 WAF 에 막히지 않게 base64 봉투 하나로 보낸다. 쓰기는 DB 함수 안에서 한 트랜잭션 (D-020)
      const { data, error } = await db.schema("catalog").rpc("apply_import", { p_payload: encodeEnvelope(importPayload(w)) });
      if (error) throw new Error(error.message);
      const r = (data ?? {}) as { set_id?: string | null; inserted?: number; updated?: number };
      return { setId: r.set_id ?? null, inserted: r.inserted ?? 0, updated: r.updated ?? 0 };
    },
  };
}

