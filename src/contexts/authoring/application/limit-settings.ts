import type { CurrentUser } from "@/contexts/access";
import { err, ok, type Result } from "@/shared/result";

/** 한도 설정 화면(W10)용 포트와 use case. 관리자만 읽고 고친다(DB 는 RLS 가, 여기서는 한 번 더 확인). */

export type LimitSettings = {
  globalMonthCapUsd: number;
  userMonthCapUsd: number;
  adminMonthCapUsd: number;
  dailyVariantCap: number;
  dailyUploadCap: number;
  stopSwitch: boolean;
  updatedAt: string | null;
};
export type LimitSettingsPatch = Omit<LimitSettings, "updatedAt">;
/** 이번 달(UTC) 확정 사용 금액 */
export type MonthUsage = { totalUsd: number };

export interface LimitSettingsRepo {
  read(): Promise<Result<LimitSettings>>;
  update(userId: string, patch: LimitSettingsPatch): Promise<Result<LimitSettings>>;
  monthUsage(monthStart: Date): Promise<Result<MonthUsage>>;
}
export type LimitSettingsDeps = { user: CurrentUser | null; settings: LimitSettingsRepo; now: () => Date };

export const MAX_CAP_USD = 1000;
export const MAX_DAILY_CAP = 1000;
const FORBIDDEN = "관리자만 사용할 수 있습니다";

const isMoney = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAX_CAP_USD;
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_DAILY_CAP;

/** 입력 검사: 모르면 거부. 금액은 마이크로달러로 반올림한다 */
export function validateLimitSettings(input: unknown): Result<LimitSettingsPatch> {
  if (typeof input !== "object" || input === null) return err("요청 값이 올바르지 않습니다");
  const p = input as LimitSettingsPatch;
  if (!isMoney(p.globalMonthCapUsd) || !isMoney(p.userMonthCapUsd) || !isMoney(p.adminMonthCapUsd)) return err(`월 상한은 0~${MAX_CAP_USD} 달러 사이 숫자여야 합니다`);
  if (!isCount(p.dailyVariantCap) || !isCount(p.dailyUploadCap)) return err(`일일 횟수는 0~${MAX_DAILY_CAP} 사이 정수여야 합니다`);
  if (typeof p.stopSwitch !== "boolean") return err("멈춤 스위치 값이 올바르지 않습니다");
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return ok({
    globalMonthCapUsd: r(p.globalMonthCapUsd),
    userMonthCapUsd: r(p.userMonthCapUsd),
    adminMonthCapUsd: r(p.adminMonthCapUsd),
    dailyVariantCap: p.dailyVariantCap,
    dailyUploadCap: p.dailyUploadCap,
    stopSwitch: p.stopSwitch,
  });
}

/** 이번 달 시작(UTC). 한도 함수(admit_job)의 월 경계와 같다 */
export const monthStartUtc = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export async function getLimitSettings(deps: LimitSettingsDeps): Promise<Result<{ settings: LimitSettings; usage: MonthUsage }>> {
  if (!deps.user?.isAdmin) return err(FORBIDDEN);
  const s = await deps.settings.read();
  if (!s.ok) return s;
  const u = await deps.settings.monthUsage(monthStartUtc(deps.now()));
  if (!u.ok) return u;
  return ok({ settings: s.data, usage: u.data });
}

export async function updateLimitSettings(deps: LimitSettingsDeps, input: unknown): Promise<Result<LimitSettings>> {
  if (!deps.user?.isAdmin) return err(FORBIDDEN);
  const v = validateLimitSettings(input);
  if (!v.ok) return v;
  return deps.settings.update(deps.user.id, v.data);
}
