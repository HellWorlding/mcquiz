/**
 * 공개 요청 알림: 디스코드 웹훅. 본문·지침·이메일은 보내지 않는다(세트 id·소유자 해시·제목만).
 * URL 이 없으면 아무것도 하지 않고, 실패·시간 초과는 삼킨다(예외 없음). URL(비밀값)은 로그에 쓰지 않는다.
 */
import { env } from "@/shared/env";
import type { NotifierPort } from "../application/ports";

export const NOTIFIER_TIMEOUT_MS = 3000;
export const NOTIFIER_TITLE_MAX = 80;

export type DiscordNotifierOptions = {
  url?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

/** 스킴 없는 도메인은 글자 사이의 점을 U+2024 로 바꿔 링크화를 끊는다(ASP․NET 처럼 읽힘).
 * 멘션·링크·서식을 일으키는 문자를 무력화하고 줄바꿈을 없애 80자로 자른다 */
export function sanitizeAlertText(text: string, max = NOTIFIER_TITLE_MAX): string {
  const swapped = text
    .replace(/\p{Cc}|\p{Cf}|[\u2028\u2029]/gu, " ")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, "[링크]")
    .replace(/(?<![\w.-])www\.\S+/gi, "[링크]")
    .replace(/\b(?:discord\.gg|discord\.com|discordapp\.com)\S*/gi, "[링크]")
    .replace(/(?<=[\p{L}\p{N}-])\.(?=\p{L})/gu, "\u2024")
    .replace(/@/g, "＠")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/[`*_~|\\[\]()]/g, "'")
    .trim();
  return Array.from(swapped).slice(0, max).join("");
}

export function discordNotifier(opts: DiscordNotifierOptions = {}): NotifierPort {
  return {
    async publishRequested(payload) {
      const url = opts.url ?? env.authoringAlertWebhookUrl;
      if (!url) return;
      const doFetch = opts.fetch ?? fetch;
      const content = `공개 요청: ${sanitizeAlertText(payload.title)} (세트 ${sanitizeAlertText(payload.setId, 64)}, 요청자 ${sanitizeAlertText(payload.ownerIdHash, 16)})`;
      try {
        const res = await doFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ content, allowed_mentions: { parse: [] }, flags: 4 }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? NOTIFIER_TIMEOUT_MS),
        });
        await res.body?.cancel?.().catch(() => {});
      } catch {
        // 알림 실패는 본 작업에 영향이 없다
      }
    },
  };
}
