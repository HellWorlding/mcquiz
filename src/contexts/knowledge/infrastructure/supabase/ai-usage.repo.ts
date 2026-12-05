import type { Db } from "@/shared/db/types";
import type { AiUsageRepo } from "../../application/ports";

/** ai_usage_consume 이 한도에 닿았을 때 올리는 오류 (SQL 의 raise 와 짝: errcode P0001 + 이 메시지). SQL 쪽 문구를 바꾸면 여기도 같이 */
const AI_LIMIT_EXCEEDED = { code: "P0001", message: "ai_limit_exceeded" };

/** 한도 기준인 사용량 기록. 사용자는 읽기만 되고(RLS), 늘리는 것은 security definer 함수 ai_usage_consume 뿐이다 (D-035) */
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
      if (error && error.code === AI_LIMIT_EXCEEDED.code && error.message === AI_LIMIT_EXCEEDED.message) return null;
      if (error) throw new Error(error.message);
      if (typeof data !== "string") throw new Error("ai_usage_consume: 빈 응답");
      return data;
    },
  };
}
