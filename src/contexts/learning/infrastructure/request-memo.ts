import { chunk, createLimiter, DB_CONCURRENCY, memoAsync, type Limiter } from "@/shared/async";
import type { QuizQuestion } from "../domain/types";
import type { LearningDeps } from "../application/ports";

/** 문항 본문을 한 번에 읽는 개수 (Catalog 의 in() 조각 크기와 같다 → Catalog 쪽은 조각당 조회 1번) */
const QUESTION_CHUNK = 200;

/** 포트의 읽기 메서드만 골라 실행기(limit)를 지나게 한다. 나머지(쓰기)는 그대로 */
function limitReads<P extends object, K extends keyof P>(port: P, keys: readonly K[], limit: Limiter): P {
  const out = { ...port };
  for (const k of keys) {
    const fn = port[k] as unknown as (...a: unknown[]) => Promise<unknown>;
    out[k] = ((...a: unknown[]) => limit(() => fn(...a))) as P[K];
  }
  return out;
}

/** ids 를 조각으로 나눠 조각마다 실행기를 지나게 읽고, 조각 순서대로 잇는다(조각 안 순서는 포트가 지킨다) */
async function chunkedRead<T>(ids: string[], limit: Limiter, read: (part: string[]) => Promise<T[]>): Promise<T[]> {
  if (ids.length === 0) return [];
  return (await Promise.all(chunk(ids, QUESTION_CHUNK).map((part) => limit(() => read(part))))).flat();
}

/**
 * 문항 본문을 문항 id 마다 기억한다: 전용 과목 검사·난이도 거르기·화면 본문이 같은 문항을 다시 읽지 않는다.
 * 기억에 없는 id 만 조각으로 읽는다. 결과는 요청한 순서(같은 id 는 처음 한 번), 읽을 수 없는 문항은 빠진다(원래 포트와 같다).
 * 실패한 조각의 id 는 기억에서 지워 다음 호출이 다시 읽는다.
 */
function memoQuestions(read: (ids: string[]) => Promise<QuizQuestion[]>, limit: Limiter) {
  const byId = new Map<string, Promise<QuizQuestion | undefined>>();
  return async (ids: string[]): Promise<QuizQuestion[]> => {
    const want = [...new Set(ids)];
    const missing = want.filter((id) => !byId.has(id));
    for (const part of chunk(missing, QUESTION_CHUNK)) {
      const rows = limit(() => read(part)).then((qs) => new Map(qs.map((q) => [q.id, q])));
      for (const id of part) {
        const one = rows.then((m) => m.get(id));
        byId.set(id, one);
        one.catch(() => {
          if (byId.get(id) === one) byId.delete(id);
        });
      }
    }
    const got = await Promise.all(want.map((id) => byId.get(id)!));
    return got.filter((q): q is QuizQuestion => !!q);
  };
}

/**
 * 화면 로더용 deps 를 만든다.
 * 1) 요청당 기억: 여러 use case 가 같은 과목·단원·세트·통계·숨김·문항 본문을 다시 읽지 않는다.
 * 2) 요청당 동시 상한: 읽기 포트는 모두 실행기 limit 하나를 지난다. 미리 읽기·문항 조각·로더 묶음이 겹쳐도
 *    같은 순간 DB 로 가는 Learning 읽기는 상한(DB_CONCURRENCY) 개를 넘지 않는다 (2026-12-26 결정).
 *    화면에서는 요청 하나가 나눠 쓰는 실행기(shared/request-limit)를 넘겨, 같은 실행기를 쓰는 다른 컨텍스트 로더와 상한을 함께 나눈다.
 * 쓰기 포트는 기억·상한 밖이다. 숨김 쓰기(hidden.add·remove)는 숨김 기억을 비운다(같은 deps 로 쓰고 다시 읽어도 새 값).
 * 서버 액션은 이 deps 를 쓰지 않는다(sessionLearningDeps). 수명은 이 객체를 만든 요청 하나(session-deps 의 React cache)다.
 */
export function withReadMemo(d: LearningDeps, limit: Limiter = createLimiter(DB_CONCURRENCY)): LearningDeps {
  const L =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
    (...a: A) =>
      limit(() => fn(...a));
  const hiddenList = memoAsync(L((userId: string) => d.hidden.list(userId)));
  const clearingHidden =
    <A extends unknown[]>(write: (...a: A) => Promise<void>) =>
    async (...a: A) => {
      try {
        await write(...a);
      } finally {
        hiddenList.clear();
      }
    };
  return {
    ...d,
    catalog: {
      ...limitReads(d.catalog, ["questionIds"], limit),
      questionsByIds: memoQuestions((ids) => d.catalog.questionsByIds(ids), limit),
      examQuestionsByIds: (ids) => chunkedRead(ids, limit, (part) => d.catalog.examQuestionsByIds(part)),
      getSubject: memoAsync(L((id: string) => d.catalog.getSubject(id))),
      getSet: memoAsync(L((id: string) => d.catalog.getSet(id))),
      getCollection: memoAsync(L((id: string) => d.catalog.getCollection(id))),
      listUnits: memoAsync(L((subjectId: string) => d.catalog.listUnits(subjectId))),
      listSets: memoAsync(L((subjectId: string) => d.catalog.listSets(subjectId))),
    },
    stats: {
      ...limitReads(d.stats, ["unitProgress", "unitAttemptCounts", "unitRoundScores", "recordedQuestionIds"], limit),
      questionStats: memoAsync(L((subjectId: string) => d.stats.questionStats(subjectId))),
      unsolvedQuestions: memoAsync(L((subjectId: string) => d.stats.unsolvedQuestions(subjectId))),
      subjectActivity: memoAsync(L(() => d.stats.subjectActivity())),
    },
    hidden: {
      list: hiddenList,
      add: clearingHidden((...a: Parameters<LearningDeps["hidden"]["add"]>) => d.hidden.add(...a)),
      remove: clearingHidden((...a: Parameters<LearningDeps["hidden"]["remove"]>) => d.hidden.remove(...a)),
    },
    sessions: limitReads(d.sessions, ["get", "listUnfinished"], limit),
    notes: limitReads(d.notes, ["forQuestions", "listAll"], limit),
    marks: limitReads(d.marks, ["listMarked"], limit),
    attempts: limitReads(d.attempts, ["listForQuestions"], limit),
    lessonProgress: limitReads(d.lessonProgress, ["listBySubject", "latest"], limit),
    exams: limitReads(d.exams, ["get", "answers", "listBySubject", "findOpen", "openContaining", "lastDurationFor"], limit),
  };
}
