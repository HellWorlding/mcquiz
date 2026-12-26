"use client";
import { useState, type ReactNode } from "react";
import { useT } from "@/shared/i18n/client";

/**
 * 키워드 요약 화면의 작은 클라이언트 섬들. 본문(키워드·원문·마무리)은 서버 컴포넌트가 그리고, 여기는 상태가 필요한 것만 둔다.
 */

/**
 * ★만 보기: 감싼 영역에 data-star-only 를 켜고 끈다. 숨기기는 서버가 그린 칸의 CSS(group-data-[star-only]/star:hidden)가 한다
 * — 본문을 브라우저로 다시 보내지 않는다. 고정 막대(★만 보기·맨 위로)를 함께 그린다.
 */
export function StarOnlyScope({ children }: { children: ReactNode }) {
  const t = useT();
  const [starOnly, setStarOnly] = useState(false);
  return (
    <div className="group/star flex flex-col gap-4" data-star-only={starOnly ? "" : undefined}>
      <div className="sticky top-14 z-10 -mx-4 flex flex-col gap-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur md:mx-0 md:rounded-xl md:border">
        <div className="flex items-center justify-between gap-2">
          <button type="button" className={`btn-sm ${starOnly ? "btn-primary" : "btn-secondary"}`} aria-pressed={starOnly} onClick={() => setStarOnly((v) => !v)}>
            {t("summary.star_only")}
          </button>
          <a href="#summary-top" className="text-sm text-muted hover:text-accent">
            {t("summary.to_top")}
          </a>
        </div>
      </div>
      {children}
    </div>
  );
}
