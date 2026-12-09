/** 기본 한도. 설정 표(조각 5)가 생기면 그 값이 우선 */
export const DEFAULT_LIMITS = {
  userMonthCapUsd: 3,
  adminMonthCapUsd: 30,
  globalMonthCapUsd: 15,
  dailyVariantCap: 20,
  dailyUploadCap: 3,
} as const;

import { failure, type AuthoringFailure } from "./failure";

export type AdmissionInput = {
  monthSpentUsd: number;
  monthReservedUsd: number;
  requestMaxUsd: number;
  userMonthCapUsd: number;
  globalMonthSpentUsd: number;
  globalMonthReservedUsd: number;
  globalMonthCapUsd: number;
  dailyCount: number;
  dailyCap: number;
  breakerOn: boolean;
  runningJobs: number;
};

export type AdmissionCode = "breaker" | "global_cap" | "user_cap" | "daily_cap" | "concurrent" | "invalid_input";
export type Admission = { ok: true } | AuthoringFailure<AdmissionCode>;

const MESSAGES: Record<AdmissionCode, string> = {
  breaker: "지금은 문항 만들기를 잠시 멈췄어요. 나중에 다시 시도해 주세요",
  concurrent: "이미 만들고 있는 작업이 있어요. 끝난 뒤에 다시 요청해 주세요",
  daily_cap: "오늘 만들 수 있는 횟수를 모두 썼어요. 내일 다시 시도해 주세요",
  user_cap: "이번 달 사용 한도에 도달했어요",
  invalid_input: "요청을 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요",
  global_cap: "이번 달 전체 사용 한도에 도달했어요. 다음 달에 다시 시도해 주세요",
};

const no = (code: AdmissionCode): Admission => failure(code, MESSAGES[code]);
/** DB(admit_job) 거부 코드를 같은 문장으로 돌려줄 때 쓴다 (저장소 어댑터) */
export const admissionFailure = (code: AdmissionCode): AuthoringFailure<AdmissionCode> => failure(code, MESSAGES[code]);
export const isAdmissionCode = (v: string): v is AdmissionCode => Object.hasOwn(MESSAGES, v);
// 부동소수 흔들림 방지: 항을 먼저 더한 뒤 한 번만 마이크로달러로 반올림해 비교 (항별 반올림은 경계에서 오차가 쌓인다)
const mu = (n: number) => Math.round(n * 1e6);

/**
 * 숫자 입력이 NaN·음수·Infinity 이면 invalid_input 으로 거부한다 (fail-closed: 모르면 막는다).
 * 전체 차단기·전체 월 상한(예약분 포함)은 관리자 요청에도 적용한다. UG22 의 "관리자 한도는 별도" 는
 * 사용자 월 상한($30)을 뜻하며 전체 상한을 면제하지 않는다.
 * 판단 순서: invalid_input → breaker → concurrent(UG36) → daily_cap(UG21) → user_cap(UG20) → global_cap. 경계(=cap)는 허용 */
export function decideAdmission(i: AdmissionInput): Admission {
  const nums = [i.monthSpentUsd, i.monthReservedUsd, i.requestMaxUsd, i.userMonthCapUsd, i.globalMonthSpentUsd,
    i.globalMonthReservedUsd, i.globalMonthCapUsd, i.dailyCount, i.dailyCap, i.runningJobs];
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return no("invalid_input");
  if (i.breakerOn) return no("breaker");
  if (i.runningJobs >= 1) return no("concurrent");
  if (i.dailyCount >= i.dailyCap) return no("daily_cap");
  if (mu(i.monthSpentUsd + i.monthReservedUsd + i.requestMaxUsd) > mu(i.userMonthCapUsd)) return no("user_cap");
  if (mu(i.globalMonthSpentUsd + i.globalMonthReservedUsd + i.requestMaxUsd) > mu(i.globalMonthCapUsd)) return no("global_cap");
  return { ok: true };
}
