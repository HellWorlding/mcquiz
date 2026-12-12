import type { Db } from "@/shared/db/types";
import type { CategoryRepo } from "../../application/ports";
import { check, must, toCategory, toModeOverviewRow } from "./mappers";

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
    async update(id, patch) {
      check(await t().update(patch).eq("id", id));
    },
    async delete(id) {
      check(await t().delete().eq("id", id));
    },
    async overview({ publicOnly }) {
      const res = await db.schema("catalog").rpc(publicOnly ? "guest_mode_overview" : "mode_overview");
      return must(res).map(toModeOverviewRow);
    },
  };
}
