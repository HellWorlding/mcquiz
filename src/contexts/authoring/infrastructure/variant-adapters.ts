import { correctOrds, difficultyToDoc, unitPathOf, type CatalogApi } from "@/contexts/catalog";
import type { KnowledgeApi } from "@/contexts/knowledge";
import type { LearningApi } from "@/contexts/learning";
import { err, ok } from "@/shared/result";
import type { EvidencePort, QuestionReadPort, RecordPort, SourceQuestion } from "../application/ports";

/** 다른 컨텍스트의 공개 API 중 쓰는 부분만 (가짜로 바꿔 테스트하려고 좁힌다) */
export type CatalogReadApi = Pick<CatalogApi, "getSubject" | "listUnits" | "questionsByIds" | "questionIds">;
export type KnowledgeEvidenceApi = Pick<KnowledgeApi, "findEvidence">;
export type LearningRecordApi = Pick<LearningApi, "hasRecords">;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 원 문항 읽기: 읽을 수 없는 문항(RLS)·정답 없는 문항·복수 정답 문항은 결과에서 빠진다(생성기는 단일 정답만 만든다, PRD-multi-answer §5.5).
 * 지문형은 catalog 에 아직 없어 passage=false
 */
export function catalogQuestionReader(catalog: CatalogReadApi): QuestionReadPort {
  return {
    async getQuestions(ids) {
      try {
        const qs = await catalog.questionsByIds([...new Set(ids)]);
        const subjects = new Map<string, Awaited<ReturnType<CatalogReadApi["getSubject"]>>>();
        const units = new Map<string, Awaited<ReturnType<CatalogReadApi["listUnits"]>>>();
        const out: SourceQuestion[] = [];
        for (const q of qs) {
          if (!subjects.has(q.subjectId)) subjects.set(q.subjectId, await catalog.getSubject(q.subjectId));
          const subject = subjects.get(q.subjectId);
          if (!subject) continue;
          // 개념 확인 문항은 변형 원본이 될 수 없다 → 읽을 수 없는 문항으로 다룬다
          if (q.kind === "check") continue;
          const choices = [...q.choices].sort((a, b) => a.ord - b.ord);
          // 정답은 선지의 정답 표시(isCorrect)로 정한다. 정답이 정확히 하나일 때만 원본이 된다
          const correct = correctOrds(choices);
          if (correct.length !== 1) continue;
          const correctIndex = choices.findIndex((c) => c.ord === correct[0]);
          if (!units.has(q.subjectId)) units.set(q.subjectId, await catalog.listUnits(q.subjectId));
          const unitPath = q.unitId ? unitPathOf(units.get(q.subjectId)!, q.unitId) : [];
          const difficulty = q.difficulty ? difficultyToDoc(q.difficulty as Parameters<typeof difficultyToDoc>[0]) : undefined;
          out.push({
            id: q.id,
            subjectId: q.subjectId,
            subjectName: subject.name,
            prompt: q.prompt,
            choices: choices.map((c) => ({ text: c.text, ...(c.explanation ? { explanation: c.explanation } : {}) })),
            correctIndex,
            ...(q.explanation ? { explanation: q.explanation } : {}),
            ...(difficulty ? { difficulty: difficulty as 1 | 2 | 3 | 4 } : {}),
            ...(unitPath.length > 0 ? { unitPath } : {}),
            passage: false,
            passageText: null,
            isPersonal: subject.visibility === "personal",
          });
        }
        return ok(out);
      } catch (e) {
        return err(message(e));
      }
    },
    async promptsInSubject(subjectId) {
      try {
        const ids = await catalog.questionIds({ kind: "subject", subjectId });
        const qs = await catalog.questionsByIds(ids);
        return ok(qs.map((q) => q.prompt));
      } catch (e) {
        return err(message(e));
      }
    },
  };
}

/** 근거: knowledge.findEvidence(문항 id) 의 상위 limit 개를 모델용 모양으로 줄인다 */
export function knowledgeEvidence(knowledge: KnowledgeEvidenceApi): EvidencePort {
  return {
    async evidenceFor(question, limit) {
      try {
        const r = await knowledge.findEvidence(question.id);
        if (!r.ok) return err(r.error);
        return ok(r.data.hits.slice(0, Math.max(0, limit)).map((h) => ({ chunkId: h.id, ...(h.heading ? { heading: h.heading } : {}), content: h.content })));
      } catch (e) {
        return err(message(e));
      }
    },
  };
}

/** 풀이 기록 확인: learning.hasRecords 를 그대로 감싼다 */
export function learningRecords(learning: LearningRecordApi): RecordPort {
  return { hasRecords: (ids) => learning.hasRecords(ids) };
}
