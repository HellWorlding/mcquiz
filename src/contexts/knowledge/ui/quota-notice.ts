import type { AiQuota } from "../domain/quota";

/** ISO 시각 → 한국 시각 "12월 31일 오전 9:30". 서버·브라우저 어디서 그려도 같은 글자(하이드레이션 일치)가 되게 손으로 만든다 */
export function kstLabel(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + 9 * 3600 * 1000);
  const h = d.getUTCHours();
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 한도를 다 썼을 때 안내 한 문장(429). 언제 다시 되는지 알면 덧붙인다. 남은 횟수가 있으면 null */
export function quotaNotice(q: AiQuota): string | null {
  if (q.remaining > 0) return null;
  if (q.limit === 0) return "이 계정은 지금 AI 질문을 쓸 수 없어요.";
  const reset = q.resetAt ? kstLabel(q.resetAt) : null;
  const head = `최근 ${q.windowHours}시간 동안 AI 질문 ${q.limit}회를 다 썼어요.`;
  return reset ? `${head} ${reset}부터 다시 물어볼 수 있어요.` : head;
}
