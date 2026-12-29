/** K5. AI 질문 한도: 12시간 창, 관리자 100 / 일반 10 / 개인 ai_limit (순수 계산) */
export const AI_WINDOW_HOURS = 12;
export const AI_LIMIT_USER = 10;
export const AI_LIMIT_ADMIN = 100;

export type AiQuota = { limit: number; used: number; remaining: number; windowHours: number; resetAt: string | null };

/** 계정별 한도(profiles.ai_limit)가 있으면 그것을, 없으면 역할 기본값 */
export function quotaLimit(user: { isAdmin: boolean; aiLimit: number | null }): number {
  return user.aiLimit ?? (user.isAdmin ? AI_LIMIT_ADMIN : AI_LIMIT_USER);
}

/** 창의 시작 시각 (이 이후의 기록만 센다) */
export function quotaWindowStart(now: Date, windowHours = AI_WINDOW_HOURS): Date {
  return new Date(now.getTime() - windowHours * 3600 * 1000);
}

/**
 * 지난 창 동안 쓴 횟수와 남은 횟수. timestamps 는 기록 시각(ISO) — 창 밖의 것은 여기서 걸러낸다.
 * resetAt = 창 안의 가장 오래된 기록이 창을 벗어나는 시각 (기록이 없으면 null)
 */
export function computeQuota(now: Date, timestamps: string[], limit: number, windowHours = AI_WINDOW_HOURS): AiQuota {
  const since = quotaWindowStart(now, windowHours).getTime();
  const inWindow = timestamps.map((t) => new Date(t).getTime()).filter((t) => t >= since && t <= now.getTime()).sort((a, b) => a - b);
  const used = inWindow.length;
  const resetAt = inWindow.length ? new Date(inWindow[0] + windowHours * 3600 * 1000).toISOString() : null;
  return { limit, used, remaining: Math.max(0, limit - used), windowHours, resetAt };
}

/** 사용량 1회를 남긴 결과 (DB 가 잠금 안에서 센 창 안 사용 횟수, 방금 것 포함) */
export type AiCharge = { at: string; used: number };

/**
 * 질문 1건을 쓴 뒤의 한도 (응답에 바로 반영). 준비 시점 값 +1 이 아니라 원장이 돌려준 used 로 만든다 —
 * 그 사이 같은 사용자의 다른 요청이 먼저 차감했어도 화면이 서버와 맞는다. resetAt 은 준비 때 것을, 없었으면 방금 사용 + 창
 */
export function quotaAfterCharge(q: AiQuota, charge: AiCharge): AiQuota {
  const resetAt = q.resetAt ?? new Date(new Date(charge.at).getTime() + q.windowHours * 3600 * 1000).toISOString();
  return { ...q, used: charge.used, remaining: Math.max(0, q.limit - charge.used), resetAt };
}

/**
 * ISO 시각 → 한국 시각 "12월 31일 오전 9:30". 서버(Vercel 은 UTC)·브라우저 어디서 만들어도 같은 글자가 되게
 * 시간대 설정에 기대지 않고 +9시간 뒤 UTC 값으로 손으로 만든다(하이드레이션 일치). 읽을 수 없으면 null
 */
export function kstLabel(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + 9 * 3600 * 1000);
  const h = d.getUTCHours();
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

const EXCEEDED_HEAD = "AI 질문 한도(";

/** 한도 초과 안내 문구 (옛 chatAction 과 같은 문장). 다시 되는 시각은 한국 시각 */
export function quotaExceededMessage(q: AiQuota): string {
  const reset = q.resetAt ? kstLabel(q.resetAt) : null;
  return `${EXCEEDED_HEAD}${q.windowHours}시간에 ${q.limit}회)를 다 썼습니다.${reset ? ` ${reset} 이후에 다시 할 수 있습니다.` : ""}`;
}

/** 서버가 돌려준 오류 문장이 한도 초과 안내인가 (화면이 같은 내용을 두 번 그리지 않게) */
export const isQuotaExceededMessage = (message: string): boolean => message.startsWith(EXCEEDED_HEAD);
