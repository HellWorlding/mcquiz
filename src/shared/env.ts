export const env = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  adminEmail: (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase(),
  /** GA4 측정 ID (G-…). 운영 배포에서만 쓴다 — analyticsEnabled */
  gaMeasurementId: (process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "").trim(),
  /** 기기 구분 코드 "코드:me,코드:near" (서버 전용, /m/<코드> 가 읽는다) */
  gaGroupCodes: process.env.GA_GROUP_CODES ?? "",
  publicGuestAccess: (process.env.PUBLIC_GUEST_ACCESS ?? "true").toLowerCase() === "true",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  openaiModel: process.env.OPENAI_MODEL || "gpt-6-luna",
  /** 자료 조각 임베딩 모델 (RAG). 바꾸면 npm run embed:chunks -- "<주제>" --force 로 다시 만든다 */
  embeddingModel: process.env.EMBEDDING_MODEL || "text-embedding-3-large",
  /** 사용자 생성(authoring): 문항을 만드는 모델과 검증하는 모델. 비우면 OPENAI_MODEL 과 같다 */
  openaiModelGenerate: process.env.OPENAI_MODEL_GENERATE || process.env.OPENAI_MODEL || "gpt-6.1-terra",
  openaiModelJudge: process.env.OPENAI_MODEL_JUDGE || process.env.OPENAI_MODEL || "gpt-6.1-terra",
  /** 공개 요청 알림(디스코드 웹훅). 비우면 알림 없이 동작한다. 서버 전용, 클라이언트·저장소에 두지 않는다 */
  authoringAlertWebhookUrl: process.env.AUTHORING_ALERT_WEBHOOK_URL ?? "",
};

export function hasOpenAI() {
  return env.openaiApiKey.length > 0;
}
