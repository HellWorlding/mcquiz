/**
 * 보내지 못한 풀이 기록 (순수). 답 기록 요청(recordAttempt)이 실패하면(배포 직후 옛 화면, 끊긴 연결) 그 기록을 문항별로 남겨
 * 다음 기록·저장·온라인 복귀·화면 다시 보이기·새로고침 뒤에 다시 보낸다. 탭 스냅샷(QuizSnapshot.unsent)에 함께 적는다.
 *
 * 기록마다 화면이 만든 키(key)가 있다 — 같은 기록을 동시에 두 번 보내지 않고(보내는 중인 키는 다시 보내지 않는다),
 * 성공하면 그 키를 줄에서 지운다. 답(Answer.recordKey)은 응답을 아직 받지 못한 자기 기록의 키를 가리킨다.
 */

export type UnsentAttempt = {
  /** 화면이 만든 기록 키 (요청마다 하나) */
  key: string;
  questionId: string;
  /** 고른 선지(원래 ord). 빈 목록 = 헷갈림만 누른 풀이 */
  selectedOrds: number[];
  confused: boolean;
  /** 이 문항에 쓴 시간(초). 헷갈림만 누른 기록은 null (예전처럼 시간 없이) */
  elapsedSec: number | null;
  /** 지금까지 실패한 보내기 횟수 (예외·일시 오류만 센다) */
  tries: number;
};

/** 한 기록을 다시 보내는 최대 횟수. 넘으면 버리고 안내(새로고침 권유)는 남긴다 */
export const MAX_SEND_TRIES = 5;

/**
 * 다시 보내도 같은 결과인 답 기록 오류 (입력·대상 오류). 줄에서 버리고 안내도 남기지 않는다.
 * use case 의 BAD_SELECTION, 서버 액션의 BAD_INPUT, record_attempt 의 raise, 잘못된 uuid
 */
const FINAL_RECORD_ERRORS = ["고른 선지가 올바르지 않습니다.", "입력이 올바르지 않습니다.", "invalid_choice", "question_not_found"];
export function isFinalRecordError(error: string): boolean {
  return FINAL_RECORD_ERRORS.includes(error) || error.startsWith("invalid input syntax");
}

/** 보내기 실패의 종류: final = 입력·대상 오류(ok:false), retry = 예외(네트워크·서버 액션 못 찾음)와 그 밖의 ok:false */
export type SendFailure = "final" | "retry";

/**
 * 실패한 보내기 뒤의 줄과 안내. final 은 버리고 안내 없음. retry 는 횟수를 하나 올려 줄에 두고 안내,
 * MAX_SEND_TRIES 에 닿으면 버리되 안내는 남긴다(gaveUp)
 */
export function afterFailedSend(list: readonly UnsentAttempt[], rec: UnsentAttempt, failure: SendFailure): { list: UnsentAttempt[]; notice: boolean; gaveUp: boolean } {
  if (failure === "final") return { list: dropUnsent(list, rec.key), notice: false, gaveUp: false };
  const tries = (list.find((x) => x.key === rec.key)?.tries ?? rec.tries) + 1;
  if (tries >= MAX_SEND_TRIES) return { list: dropUnsent(list, rec.key), notice: true, gaveUp: true };
  return { list: queueUnsent(list, { ...rec, tries }), notice: true, gaveUp: false };
}

/** 줄에 넣는다. 같은 키가 있으면 그 자리를 바꾼다 */
export function queueUnsent(list: readonly UnsentAttempt[], item: UnsentAttempt): UnsentAttempt[] {
  const at = list.findIndex((x) => x.key === item.key);
  if (at < 0) return [...list, item];
  const next = [...list];
  next[at] = item;
  return next;
}

/** 보낸 기록을 줄에서 지운다 */
export function dropUnsent(list: readonly UnsentAttempt[], key: string): UnsentAttempt[] {
  return list.filter((x) => x.key !== key);
}

/** 아직 보내지 않은 기록의 헷갈림만 바꾼다 (기록이 서버에 없으니 setConfused 대신) */
export function setUnsentConfused(list: readonly UnsentAttempt[], key: string, confused: boolean): UnsentAttempt[] {
  return list.map((x) => (x.key === key ? { ...x, confused } : x));
}

/** 헷갈림을 바꿀 때 무엇을 할지. 답을 고른 문항은 고른 선지를 빼고 새 기록을 남기지 않는다 (2026-12-29 사건) */
export type ConfusedSync = { kind: "set"; attemptId: string } | { kind: "queued"; key: string } | { kind: "record"; selectedOrds: number[] };

/**
 * 지금 답(응답을 기다리던 기록이 있으면 그 결과를 반영한 뒤)으로 헷갈림 동기화 방법을 고른다.
 * 1) 보내지 못한 자기 기록이 줄에 있으면 그 기록의 헷갈림을 바꾼다(다시 보낼 때 함께 간다)
 * 2) 서버 기록(attemptId)이 있으면 그 기록의 헷갈림을 바꾼다
 * 3) 없으면 새 기록 — 고른 선지가 있으면 그 선지로(채점 기록), 없으면 헷갈림만
 */
export function confusedSync(answer: { selectedOrds: readonly number[]; attemptId: string | null; recordKey?: string | null } | undefined, unsent: readonly UnsentAttempt[]): ConfusedSync {
  const key = answer?.recordKey;
  if (key && unsent.some((x) => x.key === key)) return { kind: "queued", key };
  if (answer?.attemptId) return { kind: "set", attemptId: answer.attemptId };
  return { kind: "record", selectedOrds: [...(answer?.selectedOrds ?? [])] };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isOrd = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);

/** 스냅샷에 적힌 줄 → 목록. 모양이 틀린 항목은 버리고, 같은 키는 처음 것만 */
export function parseUnsent(raw: unknown): UnsentAttempt[] {
  if (!Array.isArray(raw)) return [];
  const out: UnsentAttempt[] = [];
  for (const x of raw) {
    if (!isObj(x) || typeof x.key !== "string" || !x.key || typeof x.questionId !== "string" || !x.questionId || !Array.isArray(x.selectedOrds)) continue;
    if (out.some((y) => y.key === x.key)) continue;
    const elapsed = typeof x.elapsedSec === "number" && Number.isFinite(x.elapsedSec) && x.elapsedSec >= 0 ? x.elapsedSec : null;
    const tries = isOrd(x.tries) && x.tries > 0 ? x.tries : 0;
    out.push({ key: x.key, questionId: x.questionId, selectedOrds: x.selectedOrds.filter(isOrd), confused: x.confused === true, elapsedSec: elapsed, tries });
  }
  return out;
}
