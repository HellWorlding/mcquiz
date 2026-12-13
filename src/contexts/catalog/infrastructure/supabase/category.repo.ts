import type { Db } from "@/shared/db/types";
import type { CategoryRepo } from "../../application/ports";
import { must, toCategory, toModeOverviewRow } from "./mappers";

export function categoryRepo(db: Db): CategoryRepo {
  const t = () => db.schema("catalog").from("categories");
  return {
    async list() {
      const { data } = await t().select("*").order("sort").order("name");
      return (data ?? []).map(toCategory);
    },
    async create(name, sort) {
      const res = await t().insert({ name, sort }).select("*").single();
      if (res.error) throw new Error(`대분류 "${name}" 생성 실패: ${res.error.message}`);
      return toCategory(must(res));
    },
    // 바뀐 행을 돌려받아 센다: RLS 에 막히거나 이미 지워진 행은 오류 없이 0행이므로 여기서 실패로 바꾼다
    async update(id, patch) {
      if (must(await t().update(patch).eq("id", id).select("id")).length === 0) throw new Error("대분류를 찾을 수 없습니다.");
    },
    async delete(id) {
      if (must(await t().delete().eq("id", id).select("id")).length === 0) throw new Error("대분류를 찾을 수 없습니다.");
    },
    async overview({ publicOnly }) {
      const res = await db.schema("catalog").rpc(publicOnly ? "guest_mode_overview" : "mode_overview");
      return must(res).map(toModeOverviewRow);
    },
  };
}
