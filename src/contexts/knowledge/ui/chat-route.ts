import "server-only";
import { after } from "next/server";
import { getLang } from "@/shared/i18n/server";
import { sessionKnowledgeDeps } from "./deps";
import { makeChatHandler } from "./chat-handler";

/** POST /api/chat. 세션은 쿠키(RLS)로, 언어는 lang 쿠키로. 비로그인은 error 이벤트 한 줄 */
export const handleChatRequest = makeChatHandler({ deps: sessionKnowledgeDeps, lang: getLang, after });
