import { memoAsync } from "@/shared/async";
import type { LearningDeps } from "../application/ports";

/**
 * 화면 로더용: 한 요청에서 여러 use case 가 같은 과목·단원·세트·통계·숨김을 다시 읽지 않게 읽기 포트만 기억한다.
 * 쓰기 포트와 세션·기록 조회는 그대로 둔다. 서버 액션은 쓰고 다시 읽을 수 있으므로 쓰지 않는다(페이지 로더 전용).
 * 수명은 이 객체를 만든 요청 하나(session-deps 의 React cache)다.
 */
export function withReadMemo(d: LearningDeps): LearningDeps {
  return {
    ...d,
    catalog: {
      ...d.catalog,
      getSubject: memoAsync((id: string) => d.catalog.getSubject(id)),
      getSet: memoAsync((id: string) => d.catalog.getSet(id)),
      getCollection: memoAsync((id: string) => d.catalog.getCollection(id)),
      listUnits: memoAsync((subjectId: string) => d.catalog.listUnits(subjectId)),
      listSets: memoAsync((subjectId: string) => d.catalog.listSets(subjectId)),
    },
    stats: {
      ...d.stats,
      questionStats: memoAsync((subjectId: string) => d.stats.questionStats(subjectId)),
      unsolvedQuestions: memoAsync((subjectId: string) => d.stats.unsolvedQuestions(subjectId)),
      subjectActivity: memoAsync(() => d.stats.subjectActivity()),
    },
    hidden: {
      ...d.hidden,
      list: memoAsync((userId: string) => d.hidden.list(userId)),
    },
  };
}
