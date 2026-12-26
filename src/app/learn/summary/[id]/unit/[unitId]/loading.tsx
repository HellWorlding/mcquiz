/** 페이지 데이터가 오기 전에 먼저 보이는 틀. "다음 강" 을 누르자마자 반응이 있게 한다 (강 화면 모양: 뒤로 링크·제목·키워드 칸·아래 버튼 둘) */
import { getT } from "@/shared/i18n/server";

export default async function Loading() {
  const t = await getT();
  return (
    <div className="flex animate-pulse flex-col gap-4" aria-busy="true" aria-label={t("common.loading")}>
      <div className="h-4 w-16 rounded bg-border" />
      <div className="h-8 w-48 rounded-lg bg-border" />
      <div className="h-10 rounded-xl bg-border" />
      <div className="card h-40" />
      <div className="card h-24" />
      <div className="h-12 rounded-xl bg-border" />
      <p className="text-center text-sm text-muted">{t("common.loading")}</p>
    </div>
  );
}
