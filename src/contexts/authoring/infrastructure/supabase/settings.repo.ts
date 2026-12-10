import type { Db, Row } from "@/shared/db/types";
import { err, ok } from "@/shared/result";
import type { LimitSettings, LimitSettingsRepo } from "../../application/limit-settings";

/** authoring.settings 와 원장 합계. 세션 클라이언트 + RLS(관리자만 통과, 비관리자는 0행) */
const toSettings = (r: Row<"authoring", "settings">): LimitSettings => ({
  globalMonthCapUsd: Number(r.global_month_cap_usd),
  userMonthCapUsd: Number(r.user_month_cap_usd),
  adminMonthCapUsd: Number(r.admin_month_cap_usd),
  dailyVariantCap: r.daily_variant_cap,
  dailyUploadCap: r.daily_upload_cap,
  stopSwitch: r.stop_switch,
  updatedAt: r.updated_at,
});

export function settingsRepo(db: Db): LimitSettingsRepo {
  const a = () => db.schema("authoring");
  return {
    async read() {
      const { data, error } = await a().from("settings").select("*").eq("singleton", true).maybeSingle();
      if (error) return err(error.message);
      return data ? ok(toSettings(data)) : err("설정을 읽을 수 없습니다");
    },
    async update(userId, p) {
      const { data, error } = await a()
        .from("settings")
        .update({
          global_month_cap_usd: p.globalMonthCapUsd,
          user_month_cap_usd: p.userMonthCapUsd,
          admin_month_cap_usd: p.adminMonthCapUsd,
          daily_variant_cap: p.dailyVariantCap,
          daily_upload_cap: p.dailyUploadCap,
          stop_switch: p.stopSwitch,
          updated_at: new Date().toISOString(),
          updated_by: userId,
        })
        .eq("singleton", true)
        .select("*")
        .maybeSingle();
      if (error) return err(error.message);
      return data ? ok(toSettings(data)) : err("저장할 수 없습니다");
    },
    async monthUsage(from) {
      // PostgREST max_rows(1000) 에 잘리지 않도록 페이지 단위로 끝까지 더한다. 마이크로달러 정수로 합산해 부동소수 오차를 막는다
      const PAGE = 1000;
      let micro = 0;
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await a()
          .from("cost_ledger")
          .select("amount_usd")
          .eq("state", "final")
          .gte("created_at", from.toISOString())
          .order("id")
          .range(start, start + PAGE - 1);
        if (error) return err(error.message);
        const rows = data ?? [];
        for (const r of rows) micro += Math.round(Number(r.amount_usd) * 1e6);
        if (rows.length < PAGE) break;
      }
      return ok({ totalUsd: micro / 1e6 });
    },
  };
}
