import type { CurrentUser } from "@/contexts/access";
import type { Collection, Question, QuestionSet, Subject, Unit } from "../domain/types";
import type { Category, ModeOverviewRow } from "../domain/category";
import type { CatalogDeps, QuestionInsert } from "./ports";

export const admin: CurrentUser = { id: "admin", email: "a@x", displayName: null, isAdmin: true, aiLimit: null };
export const user: CurrentUser = { id: "user", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

/** 인메모리 가짜 포트. 리포지토리 동작을 단순화한 것으로, use case 흐름만 검증한다 */
export function fakeDeps(current: CurrentUser | null, seed: { subjects?: Subject[]; units?: Unit[]; questions?: Question[]; sets?: QuestionSet[]; collections?: Collection[]; categories?: Category[] } = {}) {
  let seq = 0;
  const id = (p: string) => `${p}${++seq}`;
  const subjects = [...(seed.subjects ?? [])];
  const categories = [...(seed.categories ?? [])];
  const overviewCalls: { publicOnly: boolean }[] = [];
  const units = [...(seed.units ?? [])];
  const questions = [...(seed.questions ?? [])];
  const sets = [...(seed.sets ?? [])];
  const collections = [...(seed.collections ?? [])];
  const items: { collectionId: string; questionId: string }[] = [];
  const classifyScores = new Map<string, { unitId: string; score: number }[]>();

  const fromInsert = (qid: string, setId: string | null, ord: number, q: QuestionInsert, prevFormat: Question["format"] = "markdown"): Question => ({
    id: qid,
    subjectId: q.subjectId,
    kind: "normal",
    lessonId: null,
    unitId: q.unitId,
    setId,
    ord,
    prompt: q.prompt,
    choices: q.choices.map((c) => ({ ...c, isCorrect: q.correct.includes(c.ord) })),
    correctChoice: q.correct.length === 1 ? q.correct[0] : null,
    explanation: q.explanation,
    hint: q.hint,
    topic: q.topic,
    difficulty: q.difficulty,
    trapTypes: q.trapTypes,
    tags: q.tags,
    points: q.points,
    needsReview: q.needsReview,
    unitConfidence: q.unitConfidence,
    sourceQuote: q.sourceQuote,
    sourcePage: q.sourcePage,
    // C8: 없으면 새 문항은 markdown, 덮어쓰기는 기존 값 유지 (catalog.apply_import 처럼)
    format: q.format ?? prevFormat,
  });

  const deps: CatalogDeps = {
    user: current,
    isAdmin: async () => current?.isAdmin === true,
    ai: null,
    extractText: async (_n, bytes) => new TextDecoder().decode(bytes),
    subjects: {
      list: async ({ publicOnly }) => subjects.filter((s) => !publicOnly || s.visibility === "public"),
      byId: async (sid, { publicOnly }) => subjects.find((s) => s.id === sid && (!publicOnly || s.visibility === "public")) ?? null,
      byName: async (name) => subjects.find((s) => s.name === name) ?? null,
      create: async (name, visibility) => {
        const s: Subject = { id: id("s"), name, visibility, createdAt: "", examOnly: false };
        subjects.push(s);
        return s;
      },
      setVisibility: async (sid, v) => void (subjects.find((s) => s.id === sid)!.visibility = v),
      setExamOnly: async (sid, on) => void (subjects.find((s) => s.id === sid)!.examOnly = on),
      // 실제 리포지토리처럼 바뀐 행이 없으면 실패한다
      setCategory: async (sid, cid) => {
        const s = subjects.find((x) => x.id === sid);
        if (!s) throw new Error("과목을 찾을 수 없습니다.");
        s.categoryId = cid;
      },
      setShortName: async (sid, name) => {
        const s = subjects.find((x) => x.id === sid);
        if (!s) throw new Error("과목을 찾을 수 없습니다.");
        s.shortName = name;
      },
      // 실제 함수처럼 보통 문항만, 문항 없는 과목은 행 없음 (RLS 는 흉내 내지 않는다 — service role 처럼 전부)
      questionCounts: async () => {
        const m = new Map<string, number>();
        for (const q of questions) if (q.kind === "normal") m.set(q.subjectId, (m.get(q.subjectId) ?? 0) + 1);
        return [...m].map(([subjectId, n]) => ({ subjectId, n }));
      },
    },
    categories: {
      list: async () => [...categories].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "ko")),
      create: async (name, sort) => {
        // 실제 DB 처럼 이름 유일 제약 위반이면 실패한다
        if (categories.some((c) => c.name === name)) throw new Error('duplicate key value violates unique constraint "categories_name_key"');
        const c: Category = { id: id("c"), name, sort, createdAt: "" };
        categories.push(c);
        return c;
      },
      update: async (cid, patch) => {
        const c = categories.find((x) => x.id === cid);
        if (!c) throw new Error("대분류를 찾을 수 없습니다.");
        Object.assign(c, patch);
      },
      delete: async (cid) => {
        const i = categories.findIndex((c) => c.id === cid);
        if (i < 0) throw new Error("대분류를 찾을 수 없습니다.");
        categories.splice(i, 1);
        for (const s of subjects) if (s.categoryId === cid) s.categoryId = null;
      },
      // 진짜 읽기 모델(SQL)을 흉내 낸다: practice 는 모의고사 전용이 아닌 과목, exam 은 세트가 있는 과목. 게스트는 공개 과목만
      overview: async (opts) => {
        overviewCalls.push(opts);
        const rows: ModeOverviewRow[] = [];
        for (const s of subjects) {
          if (opts.publicOnly && s.visibility !== "public") continue;
          const cat = categories.find((c) => c.id === s.categoryId) ?? null;
          const base = { categoryId: cat?.id ?? null, categoryName: cat?.name ?? null, categorySort: cat?.sort ?? null, subjectId: s.id, subjectName: s.name, shortName: s.shortName ?? null, visibility: s.visibility, examOnly: s.examOnly };
          const setCount = sets.filter((x) => x.subjectId === s.id).length;
          if (!s.examOnly) rows.push({ ...base, mode: "practice", contentCount: questions.filter((q) => q.subjectId === s.id).length });
          if (setCount > 0) rows.push({ ...base, mode: "exam", contentCount: setCount });
        }
        return rows;
      },
    },
    units: {
      list: async (sid) => units.filter((u) => u.subjectId === sid),
      byId: async (uid) => units.find((u) => u.id === uid) ?? null,
      insert: async (r) => {
        // C3: 같은 부모 아래 같은 no 는 unique 위반
        if (r.no !== null && units.some((u) => u.subjectId === r.subjectId && u.parentId === r.parentId && u.no === r.no)) throw new Error("duplicate key (parent_id, no)");
        const u: Unit = { id: id("u"), ...r, priority: null };
        units.push(u);
        return u;
      },
      insertMany: async (rows) => {
        // 실제 DB 처럼 (과목, 부모, no) 고유 인덱스 위반이면 문장 전체가 실패한다 (C3)
        if (rows.some((r) => r.no !== null && units.some((u) => u.subjectId === r.subjectId && u.parentId === r.parentId && u.no === r.no))) throw new Error("duplicate key value violates unique constraint \"units_subject_parent_no_uq\"");
        for (const r of rows) units.push({ id: id("u"), ...r, priority: null });
      },
      update: async (uid, patch) => void Object.assign(units.find((u) => u.id === uid)!, patch),
      delete: async (uid) => {
        units.splice(units.findIndex((u) => u.id === uid), 1);
        for (const q of questions) if (q.unitId === uid) q.unitId = null; // C4
      },
      subtree: async (roots) => {
        const out: string[] = [];
        for (const r of roots) {
          const stack = [r];
          while (stack.length) {
            const cur = stack.shift()!;
            if (!out.includes(cur)) out.push(cur);
            stack.push(...units.filter((u) => u.parentId === cur).map((u) => u.id));
          }
        }
        return out;
      },
      // 실제 함수(catalog.question_counts_by_unit)처럼 보통 문항만
      questionCounts: async (sid) => {
        const m = new Map<string | null, number>();
        for (const q of questions) if (q.subjectId === sid && q.kind === "normal") m.set(q.unitId, (m.get(q.unitId) ?? 0) + 1);
        return [...m].map(([unitId, n]) => ({ unitId, n }));
      },
      classify: async (sid) => classifyScores.get(sid) ?? [],
    },
    questions: {
      byIds: async (ids) => questions.filter((q) => ids.includes(q.id)),
      printRowsByIds: async (ids) => questions.filter((q) => ids.includes(q.id)).map((q) => ({ id: q.id, unitId: q.unitId, prompt: q.prompt, format: q.format, choices: q.choices, correctChoice: q.correctChoice, explanation: q.explanation })),
      idsBySet: async (setId) => questions.filter((q) => q.setId === setId).sort((a, b) => a.ord - b.ord || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((q) => q.id),
      idsInUnits: async (sid, unitIds, includeCheck = false) =>
        questions
          .filter((q) => q.subjectId === sid && q.unitId && unitIds.includes(q.unitId) && (includeCheck || q.kind === "normal"))
          .sort((a, b) => (a.setId ?? "").localeCompare(b.setId ?? "") || a.ord - b.ord)
          .map((q) => ({ id: q.id, unitId: q.unitId })),
      idsInLesson: async (lid) => questions.filter((q) => q.lessonId === lid && q.kind === "check").sort((a, b) => a.ord - b.ord).map((q) => q.id),
      idsInSubject: async (sid, includeCheck = false) => questions.filter((q) => q.subjectId === sid && (includeCheck || q.kind === "normal")).sort((a, b) => (a.setId ?? "").localeCompare(b.setId ?? "") || a.ord - b.ord).map((q) => q.id),
      search: async (sid, text, limit, includeCheck = false) => questions.filter((q) => q.subjectId === sid && (includeCheck || q.kind === "normal") && (q.prompt.includes(text) || q.explanation?.includes(text))).slice(0, limit),
      findByPrompts: async (sid, prompts) => questions.filter((q) => q.subjectId === sid && q.kind === "normal" && prompts.includes(q.prompt)).map((q) => ({ id: q.id, unitId: q.unitId, prompt: q.prompt })),
      findBySets: async (setIds) => questions.filter((q) => q.setId && setIds.includes(q.setId)).map((q) => ({ id: q.id, unitId: q.unitId, ord: q.ord })),
      sampleOf: async (sid) => questions.find((q) => q.subjectId === sid && q.kind === "normal") ?? null,
      update: async (qid, patch) => void Object.assign(questions.find((q) => q.id === qid)!, patch),
      updateChoice: async (qid, ord, patch) => void Object.assign(questions.find((q) => q.id === qid)!.choices.find((c) => c.ord === ord)!, patch),
      delete: async (qid) => void questions.splice(questions.findIndex((q) => q.id === qid), 1),
      listBodies: async (sid) =>
        questions
          .filter((q) => sid === null || q.subjectId === sid)
          .map((q) => ({ id: q.id, subjectId: q.subjectId, setId: q.setId, ord: q.ord, format: q.format, prompt: q.prompt, explanation: q.explanation, hint: q.hint, choices: q.choices }))
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), // 실제 리포지토리처럼 id 순 (점검이 다시 정렬한다)
      applyImport: async (w) => {
        // 원자적: 먼저 모두 확인하고, 하나라도 안 되면 아무것도 바꾸지 않는다 (DB 함수 catalog.apply_import 처럼)
        if (current?.isAdmin !== true) throw new Error("관리자만 문항을 넣을 수 있습니다");
        for (const u of w.updates) if (!questions.some((x) => x.id === u.id)) throw new Error(`덮어쓸 문항 ${u.id} 이(가) 없습니다`);
        for (const q of [...w.inserts, ...w.updates.map((u) => u.q)]) if (q.choices.length < 2 || q.choices.length > 10) throw new Error("선지는 2~10개");
        let setId = w.set.id;
        if (!setId && w.inserts.length) {
          const s: QuestionSet = { id: id("set"), subjectId: w.subjectId, title: w.set.title, sourceFilename: w.set.sourceFilename, createdBy: w.set.createdBy, createdAt: "" };
          sets.push(s);
          setId = s.id;
        }
        for (const r of w.inserts) questions.push(fromInsert(id("q"), setId, r.ord, r));
        for (const u of w.updates) {
          const i = questions.findIndex((x) => x.id === u.id);
          const prev = questions[i];
          const next = fromInsert(u.id, prev.setId, prev.ord, u.q, prev.format);
          // C10: keep 열은 기존 값 유지 (catalog.apply_import 처럼)
          for (const f of u.q.keep ?? []) (next as Record<string, unknown>)[f] = (prev as Record<string, unknown>)[f];
          questions[i] = next;
        }
        if (!setId && w.updates.length) setId = questions.find((x) => x.id === w.updates[0].id)?.setId ?? null;
        return { setId, inserted: w.inserts.length, updated: w.updates.length };
      },
    },
    sets: {
      list: async (sid) => ({ ok: true as const, data: sets.filter((s) => s.subjectId === sid).map((s) => ({ ...s, questionCount: questions.filter((q) => q.setId === s.id).length })) }),
      listAll: async () => sets,
      byId: async (sid) => sets.find((s) => s.id === sid) ?? null,
      idsBySourceFilename: async (sid, f) => sets.filter((s) => s.subjectId === sid && s.sourceFilename === f).map((s) => s.id),
      delete: async (sid) => {
        sets.splice(sets.findIndex((s) => s.id === sid), 1);
        for (let i = questions.length - 1; i >= 0; i--) if (questions[i].setId === sid) questions.splice(i, 1); // C5
      },
    },
    collections: {
      list: async (sid) => collections.filter((c) => c.subjectId === sid),
      byId: async (cid) => collections.find((c) => c.id === cid) ?? null,
      allRefs: async () => collections.map((c) => ({ id: c.id, parentId: c.parentId })),
      itemIds: async (ids, includeCheck = false) =>
        items.filter((i) => ids.includes(i.collectionId) && (includeCheck || questions.find((q) => q.id === i.questionId)?.kind !== "check")).map((i) => i.questionId),
      itemCounts: async (sid) => {
        const m = new Map<string, number>();
        for (const i of items) if (collections.find((c) => c.id === i.collectionId)?.subjectId === sid) m.set(i.collectionId, (m.get(i.collectionId) ?? 0) + 1);
        return m;
      },
      create: async (r) => {
        const c: Collection = { id: id("c"), subjectId: r.subjectId, parentId: r.parentId, title: r.title, sort: collections.length + 1, scope: r.scope, createdBy: r.createdBy };
        collections.push(c);
        return c;
      },
      rename: async (cid, title) => void (collections.find((c) => c.id === cid)!.title = title),
      delete: async (cid) => void collections.splice(collections.findIndex((c) => c.id === cid), 1),
      addItems: async (cid, qids) => {
        for (const q of qids) if (!items.some((i) => i.collectionId === cid && i.questionId === q)) items.push({ collectionId: cid, questionId: q });
      },
      removeItem: async (cid, qid) => void items.splice(items.findIndex((i) => i.collectionId === cid && i.questionId === qid), 1),
    },
  };
  return { deps, subjects, categories, overviewCalls, units, questions, sets, collections, items, classifyScores };
}

export const unit = (id: string, subjectId: string, parentId: string | null, no: number | null, title: string, sort = no ?? 1): Unit => ({ id, subjectId, parentId, no, title, sort, priority: null });
