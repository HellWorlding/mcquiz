import type { Db } from "@/shared/db/types";
import type { HiddenRepo } from "../../application/ports";
import { isHiddenKind } from "../../domain/hidden";

export function hiddenRepo(db: Db): HiddenRepo {
  const t = () => db.schema("learning").from("hidden_items");
  return {
    async list(userId) {
      const { data, error } = await t().select("kind, target_id, created_at").eq("user_id", userId).order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).flatMap((r) => (isHiddenKind(r.kind) ? [{ kind: r.kind, targetId: r.target_id, createdAt: r.created_at }] : []));
    },
    async add(userId, kind, targetId, at) {
      const { error } = await t().upsert({ user_id: userId, kind, target_id: targetId, created_at: at }, { onConflict: "user_id,kind,target_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    },
    async remove(userId, kind, targetId) {
      const { error } = await t().delete().eq("user_id", userId).eq("kind", kind).eq("target_id", targetId);
      if (error) throw new Error(error.message);
    },
  };
}
