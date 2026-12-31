/**
 * 풀이 화면의 답 기록 보내기 (React 밖의 상태 기계, 가짜 액션으로 단위 테스트). 2026-12-29 사건 대응.
 * - 실패한 기록만 보내지 못한 줄(UnsentAttempt)에 넣고 다시 보낸다. 같은 키는 동시에 두 번 보내지 않는다
 * - 입력·대상 오류(ok:false)는 영구히 버리고 안내 없음. 예외·그 밖의 ok:false 는 이 화면에서 MAX_SEND_TRIES 번까지,
 *   넘으면 이 화면에서는 그만 보내되 줄(스냅샷)·안내는 남긴다 — 새로고침하면 횟수를 새로 센다
 * - 오프라인이면 보내지 않고 횟수도 세지 않는다
 * - notice 는 이 기록 다시 보내기의 안내만. 다른 sync 오류(진행 저장·저장함·빼기·헷갈림 바꾸기)는 onOtherError 로 따로 알린다
 */
import type { Result } from "@/shared/result";
import { confusedSync, dropUnsent, isFinalRecordError, MAX_SEND_TRIES, queueUnsent, setUnsentConfused, type UnsentAttempt } from "../domain/unsent-attempts";

/** 답 기록 요청의 결과: 서버 기록 id, 또는 들어가지 못한 기록 키 */
export type SendResult = { attemptId: string | null } | { unsentKey: string };

export type AttemptSenderDeps = {
  record: (input: { questionId: string; selectedOrds: number[]; confused: boolean; elapsedSec: number | null; expectedUserId: string }) => Promise<Result<string | null>>;
  setConfused: (attemptId: string, confused: boolean) => Promise<Result<void>>;
  isGuest: boolean;
  /** 지금 화면의 사용자 (새 기록에 적는다). 게스트는 null */
  userId: string | null;
  isOnline: () => boolean;
  /** 화면이 숨겨지는 중이면 줄을 보내지 않는다(닫히며 끊기면 서버 반영 여부를 모른다) */
  isHidden: () => boolean;
  newKey: () => string;
  /** 줄·안내가 바뀌면 (화면 state·탭 스냅샷) */
  onChange: (s: { unsent: UnsentAttempt[]; notice: boolean }) => void;
  /** 기록이 들어갔다 (답이 그 키를 가리키면 attemptId 를 채운다) */
  onRecorded: (rec: UnsentAttempt, attemptId: string | null) => void;
  /** 입력·대상 오류로 영구히 버린 기록 (답이 그 키를 가리키면 키를 지운다 → 그 뒤 헷갈림은 선지 없는 기록) */
  onDropped: (rec: UnsentAttempt) => void;
  /** 헷갈림이 새 기록을 만든다 — 답이 그 키를 가리키게 */
  onLinked: (questionId: string, key: string) => void;
  onOtherError: () => void;
  track?: <T>(p: Promise<T>) => Promise<T>;
};

export type AnswerRef = { selectedOrds: number[]; attemptId: string | null; recordKey?: string };

export function createAttemptSender(deps: AttemptSenderDeps, initial: readonly UnsentAttempt[]) {
  let unsent: UnsentAttempt[] = [...initial];
  let notice = false;
  const tries = new Map<string, number>();
  const sending = new Map<string, Promise<SendResult>>();
  /** 이 화면에서 끝난 기록: 들어간 키 → attemptId, 영구히 버린 키. 답 state 가 다시 그려지기 전의 클릭도 이것으로 판단한다 */
  const sentIds = new Map<string, string | null>();
  const dropped = new Set<string>();
  const track = deps.track ?? (<T>(p: Promise<T>) => p);
  const emit = (list: UnsentAttempt[], n: boolean) => {
    unsent = list;
    notice = list.length > 0 && n; // 줄이 비면 이 안내는 내린다
    deps.onChange({ unsent, notice });
  };
  const queued = (key: string) => unsent.some((x) => x.key === key);

  function send(rec: UnsentAttempt): Promise<SendResult> {
    if (deps.isGuest || !rec.userId) return Promise.resolve({ attemptId: null });
    const running = sending.get(rec.key);
    if (running) return running;
    if (!deps.isOnline()) {
      emit(queueUnsent(unsent, rec), true);
      return Promise.resolve({ unsentKey: rec.key });
    }
    const run = async (): Promise<SendResult> => {
      let r: Result<string | null> | null;
      try {
        r = await track(deps.record({ questionId: rec.questionId, selectedOrds: rec.selectedOrds, confused: rec.confused, elapsedSec: rec.elapsedSec, expectedUserId: rec.userId }));
      } catch {
        r = null;
      }
      if (r?.ok) {
        sentIds.set(rec.key, r.data);
        if (queued(rec.key)) emit(dropUnsent(unsent, rec.key), notice);
        deps.onRecorded(rec, r.data);
        return { attemptId: r.data };
      }
      if (r && isFinalRecordError(r.error)) {
        dropped.add(rec.key);
        if (queued(rec.key)) emit(dropUnsent(unsent, rec.key), notice);
        deps.onDropped(rec);
        return { unsentKey: rec.key };
      }
      // 줄에 이미 있으면 그 값(그사이 바뀐 헷갈림)을 둔다
      const list = queued(rec.key) ? unsent : queueUnsent(unsent, rec);
      if (deps.isOnline()) tries.set(rec.key, (tries.get(rec.key) ?? 0) + 1);
      emit(list, true);
      return { unsentKey: rec.key };
    };
    const p = run();
    sending.set(rec.key, p);
    void p.finally(() => sending.delete(rec.key));
    return p;
  }

  /** 줄을 다시 보낸다: 보내는 중·이 화면에서 상한에 닿은 기록은 건너뛴다 */
  function flush(): void {
    if (deps.isGuest || deps.isHidden() || !deps.isOnline()) return;
    for (const rec of unsent) if (!sending.has(rec.key) && (tries.get(rec.key) ?? 0) < MAX_SEND_TRIES) void send(rec);
  }

  /** 헷갈림 동기화. 답 기록이 응답 전이면 그 결과를 기다린 뒤 고른다 (같은 문항에 채점 기록이 둘 생기지 않게) */
  async function syncConfused(questionId: string, answer: AnswerRef | undefined, next: boolean, elapsedSec: number): Promise<void> {
    if (deps.isGuest) return;
    let now: AnswerRef = answer ?? { selectedOrds: [], attemptId: null };
    // 끝난 기록이면 그 결과로: 들어갔으면 그 attemptId, 영구히 버렸으면 키 없이(선지 없는 기록)
    const settle = () => {
      const k = now.recordKey;
      if (k && sentIds.has(k)) now = { selectedOrds: now.selectedOrds, attemptId: sentIds.get(k) ?? now.attemptId };
      else if (k && dropped.has(k)) now = { selectedOrds: now.selectedOrds, attemptId: now.attemptId };
    };
    settle();
    const running = now.recordKey ? sending.get(now.recordKey) : undefined;
    if (running) {
      await running;
      settle();
    }
    const plan = confusedSync(now, unsent);
    if (plan.kind === "queued") {
      emit(setUnsentConfused(unsent, plan.key, next), notice);
      flush();
      return;
    }
    if (plan.kind === "set") {
      try {
        await track(deps.setConfused(plan.attemptId, next));
      } catch {
        deps.onOtherError();
      }
      return;
    }
    const key = deps.newKey();
    deps.onLinked(questionId, key);
    await send({ key, userId: deps.userId ?? "", questionId, selectedOrds: plan.selectedOrds, confused: next, elapsedSec: plan.selectedOrds.length > 0 ? elapsedSec : null });
  }

  return { send, flush, syncConfused, get unsent() { return unsent; }, get notice() { return notice; } };
}

export type AttemptSender = ReturnType<typeof createAttemptSender>;
