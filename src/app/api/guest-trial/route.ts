import { handleGuestTrialRequest } from "@/contexts/learning/ui/guest-trial-route";

/** 게스트 체험 쿠키 기록 (첫 답을 고른 순간). 서버 액션이 아니어서 화면을 다시 조립하지 않는다 */
export const dynamic = "force-dynamic";
export const POST = handleGuestTrialRequest;
