import { kstLabel, type AiQuota } from "../domain/quota";

/** 한도를 다 썼을 때 화면 안내 한 문장. 언제 다시 되는지 알면 덧붙인다(시각은 서버 문장과 같은 kstLabel). 남은 횟수가 있으면 null */
export function quotaNotice(q: AiQuota): string | null {
  if (q.remaining > 0) return null;
  if (q.limit === 0) return "이 계정은 지금 AI 질문을 쓸 수 없어요.";
  const reset = q.resetAt ? kstLabel(q.resetAt) : null;
  const head = `최근 ${q.windowHours}시간 동안 AI 질문 ${q.limit}회를 다 썼어요.`;
  return reset ? `${head} ${reset}부터 다시 물어볼 수 있어요.` : head;
}
