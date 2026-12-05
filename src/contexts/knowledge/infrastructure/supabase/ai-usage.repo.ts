import type { Db } from "@/shared/db/types";
import type { AiUsageRepo } from "../../application/ports";

/** ai_usage_consume(_counted) 가 한도에 닿았을 때 올리는 오류 (SQL 의 raise 와 짝: errcode P0001 + 이 메시지). SQL 쪽 문구를 바꾸면 여기도 같이 */
const AI_LIMIT_EXCEEDED = { code: "P0001", message: "ai_limit_exceeded" };

/** 한도 기준인 사용량 기록. 사용자는 읽기만 되고(RLS), 늘리는 것은 security definer 함수 ai_usage_consume(_counted) 뿐이다 (D-035) */
export function aiUsageRepo(db: Db): AiUsageRepo {
  const k = () => db.schema("knowledge");
  return {
    async timestampsSince(userId, sinceIso) {
      const { data, error } = await k().from("ai_usage").select("created_at").eq("user_id", userId).gte("created_at", sinceIso).order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => r.created_at);
    },
    async consume(limit) {
      // 창 안 사용 횟수도 함께 받는 함수 (T-085). 옛 ai_usage_consume 은 배포 창 동안 옛 앱을 위해 남겨 둔다
      const { data, error } = await k().rpc("ai_usage_consume_counted", { p_limit: limit });
      if (error && error.code === AI_LIMIT_EXCEEDED.code && error.message === AI_LIMIT_EXCEEDED.message) return null;
      if (error) throw new Error(error.message);
      const v = data as { at?: unknown; used?: unknown } | null;
      if (!v || typeof v.at !== "string" || typeof v.used !== "number") throw new Error("ai_usage_consume_counted: 빈 응답");
      return { at: v.at, used: v.used };
    },
  };
}
