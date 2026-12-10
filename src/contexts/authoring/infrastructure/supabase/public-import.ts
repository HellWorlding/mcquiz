import { difficultyFromDoc, ensureUnitPath, type QuestionInsert } from "@/contexts/catalog";
import { makeCatalogDeps } from "@/contexts/catalog/server";
import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { err, ok } from "@/shared/result";
import type { PublicImportPort } from "../../application/ports";

/**
 * 승인 반입 어댑터 (UG4·UG6). catalog 의 apply_import(questions.applyImport) 로 새 문항만 넣는다 — 덮어쓰기(updates)는 항상 비어 있고,
 * sourceFilename 은 null. saveQuestionSet 은 부르지 않는다. 관리자 세션 + 공개/제한 과목만(개인 과목 거부).
 * existingPrompts 는 catalog 의 정확 일치 조회(findByPrompts)다. 공백·대소문자 차이의 정규화 비교는 use case 가 한 번 더 한다.
 */
export function publicImport(db: Db, user: CurrentUser | null): PublicImportPort {
  const deps = () => makeCatalogDeps(db, user, { ai: null });
  const publicSubject = async (d: ReturnType<typeof deps>, subjectId: string) => {
    if (!user?.isAdmin) return err("관리자만 할 수 있습니다");
    const s = await d.subjects.byId(subjectId, { publicOnly: false });
    if (!s) return err("과목을 찾을 수 없습니다");
    if (s.visibility === "personal") return err("개인 과목에는 공개할 수 없습니다");
    return ok(s);
  };
  return {
    async existingPrompts(subjectId, prompts) {
      try {
        const d = deps();
        const s = await publicSubject(d, subjectId);
        if (!s.ok) return s;
        const found: string[] = [];
        for (let i = 0; i < prompts.length; i += 100) found.push(...(await d.questions.findByPrompts(subjectId, prompts.slice(i, i + 100))).map((r) => r.prompt));
        return ok(found);
      } catch (e) {
        return err((e as Error).message);
      }
    },
    async importNew(input) {
      try {
        const d = deps();
        const s = await publicSubject(d, input.subjectId);
        if (!s.ok) return s;
        const units = await d.units.list(input.subjectId);
        const unitId = await ensureUnitPath(d, input.subjectId, input.unitPath, units);
        const inserts = input.questions.map((q, i): QuestionInsert & { ord: number } => ({
          subjectId: input.subjectId,
          unitId,
          unitConfidence: 1,
          prompt: q.prompt,
          choices: q.choices.map((c, j) => ({ ord: j + 1, text: c.text, explanation: c.explanation ?? null })),
          correct: q.correct,
          explanation: q.explanation ?? null,
          hint: q.hint ?? null,
          tags: q.tags,
          points: null,
          topic: null,
          difficulty: q.difficulty ? difficultyFromDoc(String(q.difficulty)) : null,
          trapTypes: [],
          sourceQuote: null,
          sourcePage: null,
          needsReview: q.correct === null,
          keep: [],
          ord: i + 1,
        }));
        const r = await d.questions.applyImport({
          subjectId: input.subjectId,
          set: { id: null, title: input.title, sourceFilename: input.sourceFilename, createdBy: user?.id ?? null },
          inserts,
          updates: [],
        });
        return ok({ setId: r.setId, inserted: r.inserted });
      } catch (e) {
        return err((e as Error).message);
      }
    },
  };
}
