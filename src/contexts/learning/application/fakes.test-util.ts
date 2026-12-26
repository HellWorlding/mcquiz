/** 테스트용 인메모리 포트 (vitest 전용. 런타임 코드에서 import 하지 않는다) */
import type { CurrentUser } from "@/contexts/access";
import { gradeSelection } from "@/shared/answer";
import { ok } from "@/shared/result";
import { emptyStat } from "../domain/saved-box";
import { roundScores } from "../domain/round-scores";
import { examQuestionView } from "../domain/mock-exam";
import { gradeQuizAnswer } from "../domain/runner";
import type { LessonProgress } from "../domain/lesson-progress";
import type { HiddenKind } from "../domain/hidden";
import type { Attempt, LearningUnit, MarkKind, QuestionStat, QuizQuestion, QuizSession } from "../domain/types";
import type { ExamAnswerRow, ExamSittingRow, LearningDeps, SessionRow } from "./ports";

export const user: CurrentUser = { id: "u1", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

/** 가짜 문항. 선지의 is_correct 를 주지 않으면 correct_choice 로 채운다 (catalog 에서 읽은 선지에는 늘 있다) */
export const makeQuestion = (id: string, over: Partial<QuizQuestion> = {}): QuizQuestion => withCorrectMarks({
  id,
  subject_id: "S",
  unit_id: "unitA",
  set_id: "set1",
  ord: Number(id.replace(/\D/g, "")) || 1,
  prompt: `문제 ${id}`,
  correct_choice: 1,
  explanation: null,
  hint: null,
  topic: null,
  difficulty: "medium",
  trap_types: [],
  tags: [],
  points: null,
  needs_review: false,
  source_quote: null,
  source_page: null,
  format: "markdown",
  choices: [
    { ord: 1, text: "가", explanation: null },
    { ord: 2, text: "나", explanation: null },
    { ord: 3, text: "다", explanation: null },
    { ord: 4, text: "라", explanation: null },
  ],
  ...over,
});

function withCorrectMarks(q: QuizQuestion): QuizQuestion {
  return { ...q, choices: q.choices.map((c) => ({ ...c, is_correct: c.is_correct ?? c.ord === q.correct_choice })) };
}

export type FakeState = {
  questions: QuizQuestion[];
  units: LearningUnit[];
  attempts: Attempt[];
  marks: { userId: string; questionId: string; kind: MarkKind; at: string }[];
  notes: { userId: string; questionId: string; content: string; updatedAt: string }[];
  hidden: { userId: string; kind: HiddenKind; targetId: string; createdAt: string }[];
  sessions: QuizSession[];
  /** question_stats 를 흉내 내는 집계 (SQL 대신 테스트가 직접 지정) */
  stats: QuestionStat[];
  /** 레슨 진도 (판정은 DB 몫이라 가짜는 저장만 한다. finishResult 로 판정 결과를 지정) */
  lessonProgress: LessonProgress[];
  /** 모의고사 응시·답안. examKey 는 채점용 정답표(문항 id → 정답 ord 또는 ord 목록, 없으면 오답) */
  exams: ExamSittingRow[];
  examAnswers: (ExamAnswerRow & { sittingId: string })[];
  examKey: Record<string, number | number[]>;
  sets: { id: string; title: string; subjectId?: string }[];
  collections: { id: string; subjectId: string }[];
  /** 묶음 id → 문항 id (questionIds({kind:"collection"}) 용) */
  collectionItems: Record<string, string[]>;
  /** 개념 확인 문항 id (questionIds 는 scope.includeCheck 일 때만 돌려준다) */
  checkIds: string[];
  /** 모의고사 전용 과목 id */
  examOnlySubjects: string[];
  now: string;
  seed: number;
};

export function fakeDeps(current: CurrentUser | null, init: Partial<FakeState> = {}) {
  const st: FakeState = {
    questions: init.questions ?? [],
    units: init.units ?? [{ id: "unitA", parent_id: null, no: 1, title: "기초", sort: 0, priority: null }],
    attempts: init.attempts ?? [],
    marks: init.marks ?? [],
    notes: init.notes ?? [],
    hidden: init.hidden ?? [],
    sessions: init.sessions ?? [],
    stats: init.stats ?? [],
    lessonProgress: init.lessonProgress ?? [],
    exams: init.exams ?? [],
    examAnswers: init.examAnswers ?? [],
    examKey: init.examKey ?? {},
    sets: init.sets ?? [{ id: "set1", title: "세트 1" }],
    collections: init.collections ?? [],
    collectionItems: init.collectionItems ?? {},
    checkIds: init.checkIds ?? [],
    examOnlySubjects: init.examOnlySubjects ?? [],
    now: init.now ?? "2026-11-28T00:00:00.000Z",
    seed: init.seed ?? 7,
  };
  let seq = 0;
  const byId = new Map(st.questions.map((q) => [q.id, q]));
  // DB 함수 흉내: 본인만, 유예 5초, 제출 1회, submitted_at = least(지금, 마감), 사유는 시각으로
  const ms = (t: string) => Date.parse(t);
  const own = (id: string) => {
    const s = st.exams.find((x) => x.id === id && x.userId === current?.id);
    if (!s) throw new Error("응시를 찾을 수 없습니다");
    return s;
  };
  const deadline = (s: ExamSittingRow) => ms(s.startedAt) + s.durationSec * 1000;
  const deps: LearningDeps = {
    user: current,
    isAdmin: async () => current?.isAdmin === true,
    attempts: {
      // DB 함수 learning.record_attempt 흉내: 문항이 있어야 하고(읽기 권한), 고른 ord 는 그 문항의 선지(MA4), 채점은 선지의 is_correct (MA16)
      async record(a) {
        const q = st.questions.find((x) => x.id === a.questionId);
        if (!q) throw new Error("question_not_found");
        if (!a.selectedOrds.every((o) => q.choices.some((c) => c.ord === o))) throw new Error("invalid_choice");
        const isCorrect = gradeQuizAnswer(q.choices, a.selectedOrds);
        // 가짜 데이터에 정답 표시가 빠졌으면 조용히 미채점(null)으로 넘기지 않는다
        if (isCorrect === "missing") throw new Error(`가짜 문항 ${q.id} 의 선지에 is_correct 가 없습니다`);
        const id = `att${++seq}`;
        st.attempts.push({ id, ...a, isCorrect, createdAt: st.now });
        return id;
      },
      async setConfused(id, userId, confused) {
        const a = st.attempts.find((x) => x.id === id && (x as Attempt & { userId?: string }).userId === userId);
        if (a) a.confused = confused;
      },
      async listForQuestions(userId, ids) {
        return st.attempts.filter((a) => (a as Attempt & { userId?: string }).userId === userId && ids.includes(a.questionId));
      },
    },
    sessions: {
      async get(id) {
        return st.sessions.find((s) => s.id === id && s.userId === current?.id) ?? null;
      },
      async listUnfinished(subjectId, limit) {
        return st.sessions
          .filter((s) => s.userId === current?.id && s.subjectId === subjectId && !s.finished)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, limit)
          .map((s) => ({ id: s.id, title: s.title, position: s.position, total: s.questionIds.length, updatedAt: s.updatedAt }));
      },
      async insert(userId, row: SessionRow) {
        const id = `ses${++seq}`;
        st.sessions.push({ id, userId, ...row, answers: row.answers as QuizSession["answers"] });
        return id;
      },
      async update(id, userId, row) {
        const i = st.sessions.findIndex((s) => s.id === id && s.userId === userId);
        if (i < 0) throw new Error("no session");
        st.sessions[i] = { ...st.sessions[i], ...row, answers: row.answers as QuizSession["answers"] };
      },
      async delete(id, userId) {
        st.sessions = st.sessions.filter((s) => !(s.id === id && s.userId === userId));
      },
    },
    marks: {
      async upsert(userId, ids, kind, at) {
        for (const questionId of ids) {
          const m = st.marks.find((x) => x.userId === userId && x.questionId === questionId && x.kind === kind);
          if (m) m.at = at;
          else st.marks.push({ userId, questionId, kind, at });
        }
      },
      async remove(userId, ids, kind) {
        st.marks = st.marks.filter((m) => !(m.userId === userId && m.kind === kind && ids.includes(m.questionId)));
      },
      async listMarked(userId, ids, kind) {
        return st.marks.filter((m) => m.userId === userId && m.kind === kind && ids.includes(m.questionId)).map((m) => m.questionId);
      },
    },
    notes: {
      async upsert(userId, questionId, content, at) {
        const n = st.notes.find((x) => x.userId === userId && x.questionId === questionId);
        if (n) Object.assign(n, { content, updatedAt: at });
        else st.notes.push({ userId, questionId, content, updatedAt: at });
      },
      async remove(userId, questionId) {
        st.notes = st.notes.filter((n) => !(n.userId === userId && n.questionId === questionId));
      },
      async forQuestions(userId, ids) {
        return new Map(st.notes.filter((n) => n.userId === userId && ids.includes(n.questionId)).map((n) => [n.questionId, n.content]));
      },
      async listAll(userId) {
        return st.notes.filter((n) => n.userId === userId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      },
    },
    hidden: {
      async list(userId) {
        return st.hidden.filter((h) => h.userId === userId).map(({ kind, targetId, createdAt }) => ({ kind, targetId, createdAt }));
      },
      async add(userId, kind, targetId, at) {
        if (!st.hidden.some((h) => h.userId === userId && h.kind === kind && h.targetId === targetId)) st.hidden.push({ userId, kind, targetId, createdAt: at });
      },
      async remove(userId, kind, targetId) {
        st.hidden = st.hidden.filter((h) => !(h.userId === userId && h.kind === kind && h.targetId === targetId));
      },
    },
    lessonProgress: {
      async recordPage(lessonId, page, pageCount) {
        let p = st.lessonProgress.find((x) => x.lessonId === lessonId);
        if (!p) {
          p = { lessonId, subjectId: "S", lastPage: page, maxPage: page, pageCount, checkRounds: 0, completedAt: null, completedReason: null };
          st.lessonProgress.push(p);
        }
        Object.assign(p, { lastPage: page, maxPage: Math.max(p.maxPage, page), pageCount });
        return { ...p };
      },
      async finishCheckRound(lessonId) {
        const p = st.lessonProgress.find((x) => x.lessonId === lessonId);
        if (!p) throw new Error("lesson_not_found");
        p.checkRounds += 1;
        return { ...p };
      },
      async listBySubject(_userId, subjectId) {
        return st.lessonProgress.filter((x) => x.subjectId === subjectId);
      },
      async latest() {
        const p = st.lessonProgress.at(-1);
        return p ? { lessonId: p.lessonId, subjectId: p.subjectId, updatedAt: "2026-12-13T00:00:00Z" } : null;
      },
    },
    exams: {
      async start(i) {
        if (!current) throw new Error("로그인이 필요합니다");
        // 같은 시험지의 미제출 응시: 유예 안이면 그 id, 지났으면 시간 초과 확정 후 새로
        const open = await deps.exams.findOpen(i.subjectId, i.paperRef);
        if (open && ms(st.now) <= deadline(open) + 5000) return open.id;
        if (open) await deps.exams.submit(open.id, "timeout");
        const id = `exam${++seq}`;
        st.exams.push({ id, userId: current.id, ...i, startedAt: st.now, submittedAt: null, submitReason: null, correctCount: null, total: i.questionIds.length, createdAt: st.now });
        return id;
      },
      async get(id) {
        const s = st.exams.find((x) => x.id === id && x.userId === current?.id);
        return s ? { ...s } : null; // DB 처럼 사본
      },
      async answers(id) {
        // RLS: 남의 응시 답안은 빈 목록
        if (!st.exams.some((x) => x.id === id && x.userId === current?.id)) return [];
        return st.examAnswers.filter((a) => a.sittingId === id).map((a) => ({ questionId: a.questionId, selectedOrds: [...a.selectedOrds], confused: a.confused, answeredAt: a.answeredAt, isCorrect: a.isCorrect }));
      },
      async answer({ sittingId, questionId, selectedOrds, confused }) {
        const s = own(sittingId);
        if (s.submittedAt) throw new Error("이미 제출한 응시입니다");
        if (ms(st.now) > deadline(s) + 5000) throw new Error("시험 시간이 끝났습니다");
        if (!s.questionIds.includes(questionId)) throw new Error("시험지에 없는 문항입니다");
        if (!selectedOrds.every((o) => o >= 1 && o <= 10)) throw new Error("선지 번호는 1~10 입니다");
        // DB 와 같다: 새로 고른 ord 만 그 문항의 선지인지 본다(이미 저장된 ord 는 다시 검사하지 않음). 없는 문항이면 선지 0개로 본다
        const a = st.examAnswers.find((x) => x.sittingId === sittingId && x.questionId === questionId);
        const choices = st.questions.find((x) => x.id === questionId)?.choices ?? [];
        if (!selectedOrds.every((o) => a?.selectedOrds.includes(o) || choices.some((c) => c.ord === o))) throw new Error("이 문항에 없는 선지입니다");
        if (a) Object.assign(a, { selectedOrds: [...selectedOrds], confused: confused ?? a.confused, answeredAt: st.now });
        else st.examAnswers.push({ sittingId, questionId, selectedOrds: [...selectedOrds], confused: confused ?? false, answeredAt: st.now, isCorrect: null });
      },
      async submit(id) {
        const s = own(id);
        if (s.submittedAt) return { ...s };
        let correct = 0;
        for (const a of st.examAnswers.filter((x) => x.sittingId === id)) {
          // DB exam_finalize 와 같은 규칙: 집합이 같을 때만 정답, 고른 선지 없음·정답 미지정은 오답(MA15)
          a.isCorrect = gradeSelection([st.examKey[a.questionId] ?? []].flat(), a.selectedOrds) === true;
          if (a.isCorrect) correct++;
        }
        const now = ms(st.now);
        const timeout = now >= deadline(s);
        Object.assign(s, { submittedAt: new Date(Math.min(now, deadline(s))).toISOString(), submitReason: timeout ? "timeout" : "manual", correctCount: correct });
        return { ...s };
      },
      async listBySubject(subjectId, limit) {
        return [...st.exams].reverse().filter((x) => x.userId === current?.id && x.subjectId === subjectId).sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).slice(0, limit).map((x) => ({ ...x }));
      },
      async findOpen(subjectId, paperRef) {
        const ref = JSON.stringify(paperRef);
        return (await deps.exams.listBySubject(subjectId, Infinity)).find((x) => x.submittedAt === null && JSON.stringify(x.paperRef) === ref) ?? null;
      },
      async openContaining(questionId) {
        return st.exams.filter((x) => x.userId === current?.id && x.submittedAt === null && x.questionIds.includes(questionId)).map((x) => ({ ...x }));
      },
      async lastDurationFor(subjectId, paperRef) {
        const ref = JSON.stringify(paperRef);
        return (await deps.exams.listBySubject(subjectId, Infinity)).find((x) => JSON.stringify(x.paperRef) === ref)?.durationSec ?? null;
      },
    },
    stats: {
      async recordedQuestionIds(ids) {
        const me = current?.id;
        const sittings = new Set(st.exams.filter((x) => x.userId === me).map((x) => x.id));
        const has = new Set<string>([
          ...st.attempts.filter((a) => (a as Attempt & { userId?: string }).userId === me).map((a) => a.questionId),
          ...st.marks.filter((m) => m.userId === me).map((m) => m.questionId),
          ...st.notes.filter((n) => n.userId === me).map((n) => n.questionId),
          ...st.examAnswers.filter((a) => sittings.has(a.sittingId)).map((a) => a.questionId),
        ]);
        return new Set(ids.filter((id) => has.has(id)));
      },
      async questionStats() {
        return st.stats;
      },
      async unsolvedQuestions() {
        const solved = new Set(st.stats.filter((s) => s.attemptCount > 0).map((s) => s.questionId));
        return st.questions.filter((q) => !solved.has(q.id)).map((q) => ({ id: q.id, unitId: q.unit_id, setId: q.set_id, tags: q.tags }));
      },
      async unitProgress() {
        return [];
      },
      async unitAttemptCounts() {
        return [];
      },
      async unitRoundScores() {
        return roundScores(st.attempts.map((a) => ({ ...a, unitId: byId.get(a.questionId)?.unit_id ?? null })));
      },
      async subjectActivity() {
        return [];
      },
    },
    catalog: {
      async questionsByIds(ids) {
        return ids.map((id) => byId.get(id)).filter((q): q is QuizQuestion => !!q);
      },
      async examQuestionsByIds(ids) {
        return (await deps.catalog.questionsByIds(ids)).map(examQuestionView);
      },
      async questionIds(scope) {
        const kept = (id: string) => (scope.kind !== "set" && scope.includeCheck) || !st.checkIds.includes(id);
        if (scope.kind === "subject") return st.questions.filter((q) => q.subject_id === scope.subjectId && kept(q.id)).map((q) => q.id);
        if (scope.kind === "units") return st.questions.filter((q) => q.subject_id === scope.subjectId && q.unit_id && scope.unitIds.includes(q.unit_id) && kept(q.id)).map((q) => q.id);
        if (scope.kind === "set") return st.questions.filter((q) => q.set_id === scope.setId).map((q) => q.id);
        if (scope.kind === "collection") return st.collectionItems[scope.collectionId] ?? [];
        return [];
      },
      async listUnits() {
        return st.units;
      },
      async listSets() {
        return ok(st.sets.map((s) => ({ ...s, createdAt: "2026-01-01T00:00:00Z" })));
      },
      async getSet(setId) {
        const s = st.sets.find((x) => x.id === setId);
        return s ? { id: s.id, title: s.title, subjectId: s.subjectId ?? "S" } : null;
      },
      async getSubject(id) {
        return id === "S" || st.examOnlySubjects.includes(id) ? { id, name: `과목 ${id}`, examOnly: st.examOnlySubjects.includes(id) } : null;
      },
      async getCollection(collectionId) {
        return st.collections.find((c) => c.id === collectionId) ?? null;
      },
    },
    clock: { now: () => st.now },
    rng: { seed: () => st.seed },
  };
  return { deps, st };
}

export const stat = (id: string, over: Partial<QuestionStat> = {}): QuestionStat => ({ ...emptyStat(id, { unitId: "unitA", setId: "set1" }), ...over });
