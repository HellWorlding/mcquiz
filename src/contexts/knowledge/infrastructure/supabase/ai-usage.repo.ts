import type { Db } from "@/shared/db/types";
import type { AiUsageRepo } from "../../application/ports";

/** 한도 기준인 사용량 기록. 사용자는 읽기만 되고(RLS), 늘리는 것은 security definer 함수 ai_usage_consume 뿐이다 (D-035) */
/** ai_usage_consume 이 한도에 닿았을 때 올리는 메시지 (errcode P0001) */
const AI_LIMIT_EXCEEDED = "ai_limit_exceeded";

export function aiUsageRepo(db: Db): AiUsageRepo {
  const k = () => db.schema("knowledge");
  return {
    async timestampsSince(userId, sinceIso) {
      const { data, error } = await k().from("ai_usage").select("created_at").eq("user_id", userId).gte("created_at", sinceIso).order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => r.created_at);
    },
    async consume(limit) {
      const { data, error } = await k().rpc("ai_usage_consume", { p_limit: limit });
      if (error?.message === AI_LIMIT_EXCEEDED) return null;
      if (error) throw new Error(error.message);
      if (typeof data !== "string") throw new Error("ai_usage_consume: 빈 응답");
      return data;
    },
  };
}
