"use client";
import { shouldRestoreFocus } from "./focus-restore";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LimitSettings, MonthUsage } from "../../application/limit-settings";
import { updateLimitSettingsAction } from "../actions";

// i18n 이전은 팀장: 아래 한국어 문자열은 키로 옮길 예정
const usd = (n: number) => `$${n.toFixed(2)}`;

export function LimitSettingsForm({ settings, usage }: { settings: LimitSettings; usage: MonthUsage }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [f, setF] = useState({
    globalMonthCapUsd: String(settings.globalMonthCapUsd),
    userMonthCapUsd: String(settings.userMonthCapUsd),
    adminMonthCapUsd: String(settings.adminMonthCapUsd),
    dailyVariantCap: String(settings.dailyVariantCap),
    dailyUploadCap: String(settings.dailyUploadCap),
    stopSwitch: settings.stopSwitch,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

  const lastFocus = useRef<HTMLElement | null>(null);
  // pending true→false 로 입력이 다시 enabled 가 된 렌더 뒤에 복원한다(disabled 요소는 focus() 가 무시된다)
  const wasPending = useRef(false);
  useEffect(() => {
    // 사용자가 저장 중 직접 옮긴 포커스는 건드리지 않는다: body(또는 없음)로 떨어졌을 때만 되돌린다
    if (wasPending.current && !pending && shouldRestoreFocus(document.activeElement, document.body, lastFocus.current)) lastFocus.current?.focus();
    wasPending.current = pending;
  }, [pending]);
  const save = () => {
    // 저장 중 입력이 disabled 가 되면 포커스가 body 로 떨어진다 — 끝난 뒤 되돌린다
    lastFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    startTransition(async () => {
      const r = await updateLimitSettingsAction({
        globalMonthCapUsd: num(f.globalMonthCapUsd),
        userMonthCapUsd: num(f.userMonthCapUsd),
        adminMonthCapUsd: num(f.adminMonthCapUsd),
        dailyVariantCap: num(f.dailyVariantCap),
        dailyUploadCap: num(f.dailyUploadCap),
        stopSwitch: f.stopSwitch,
      });
      setMsg(r.ok ? { ok: true, text: "저장했습니다" } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  };

  const field = (k: Exclude<keyof typeof f, "stopSwitch">, label: string, step: string) => (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <input className="input" disabled={pending} type="number" inputMode="decimal" min={0} step={step} value={f[k]} onChange={set(k)} />
    </label>
  );

  return (
    <div className="flex flex-col gap-3">
      <section className="card flex flex-col gap-1">
        <h2 className="font-semibold">이번 달 사용 금액 (UTC 기준, 확정분만. 진행 중 예약분은 포함 안 됨)</h2>
        <p className="text-2xl font-bold">
          {usd(usage.totalUsd)} <span className="text-sm font-normal text-muted">/ 전체 상한 {usd(settings.globalMonthCapUsd)}</span>
        </p>
      </section>
      <section className="card flex flex-col gap-2">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" disabled={pending} checked={f.stopSwitch} onChange={set("stopSwitch")} />
          <span>
            <span className="font-semibold">멈춤 스위치</span>
            <span className="block break-words text-sm text-muted">켜면 새 문항 만들기 요청을 받지 않습니다. 이미 접수된 작업에는 영향이 없습니다.</span>
          </span>
        </label>
      </section>
      <section className="card grid gap-3 sm:grid-cols-2">
        {field("globalMonthCapUsd", "전체 월 상한 ($)", "0.5")}
        {field("userMonthCapUsd", "회원 월 상한 ($)", "0.5")}
        {field("adminMonthCapUsd", "관리자 월 상한 ($)", "0.5")}
        {field("dailyVariantCap", "일일 변형 횟수", "1")}
        {field("dailyUploadCap", "일일 업로드 횟수", "1")}
      </section>
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending} onClick={save}>
          {pending ? "저장 중…" : "저장"}
        </button>
        {msg && <span className={`text-sm ${msg.ok ? "text-ok" : "text-warn"}`}>{msg.text}</span>}
      </div>
      {settings.updatedAt && <p className="text-xs text-muted">마지막 수정 {new Date(settings.updatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</p>}
    </div>
  );
}
