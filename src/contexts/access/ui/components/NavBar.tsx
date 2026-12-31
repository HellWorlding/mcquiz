"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/shared/ui/use-dialog";
import { setLangAction } from "@/shared/i18n/actions";
import { useLang, useT } from "@/shared/i18n/client";
import { signoutAction } from "../actions";
import { keepsPage, parseLeaveGuard, type LeaveKind } from "./leave-guard";

type Props = { signedIn: boolean; isAdmin: boolean };

/** 이 표시가 붙은 링크는 풀이 중(<html data-leave-guard>)에 누르면 먼저 확인을 받는다 */
const GUARD = { "data-confirm-leave": "" };
const readGuard = () => parseLeaveGuard(document.documentElement.dataset.leaveGuard);

const ICON = {
  saved: "M6 4h12v16l-6-4-6 4z",
  notes: "M5 4h10l4 4v12H5zM14 4v5h5M8 13h8M8 17h5",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  lang: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  menu: "M4 7h16M4 12h16M4 17h16",
  login: "M14 4h5v16h-5M10 8l4 4-4 4M14 12H3",
};

function Icon({ d, className = "h-5 w-5", stroke = 1.8 }: { d: string; className?: string; stroke?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** 폰 위 줄 칸: 아이콘 위·짧은 글자 아래, 누르는 자리 44px 이상 */
const TAB = "inline-flex h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-accent-ink transition hover:bg-accent-soft/40 active:scale-90 motion-reduce:active:scale-100";
const TAB_LABEL = "whitespace-nowrap text-[11px] font-bold leading-snug";
/** 메뉴 시트 한 줄 */
const ROW = "flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-base font-semibold hover:bg-accent-soft/40 aria-[current=page]:bg-accent-soft/40 aria-[current=page]:text-accent";

/**
 * 머리 줄 (2026-12-30 결정). 넓은 화면(md 이상)은 예전 그대로 한 줄 메뉴.
 * 폰은 MCQuiz · 저장함 · 메모 · 계정 · 언어 · [메뉴] 만 두고, [메뉴] 는 모든 항목을 담은 아래 시트를 연다.
 * MCQuiz 는 언제나 첫 화면(/). 풀이 중(QuizRunner·ExamRunner 가 <html data-leave-guard> 를 붙인 동안)에 메뉴 링크를 누르면 먼저 묻는다.
 * 확인은 window 캡처 단계에서 가로챈다 — 위쪽 진행 막대(document 캡처)가 이동으로 세기 전에.
 * 루트 레이아웃에 있어 이동해도 상태가 남으므로, 주소가 바뀌거나 풀이 표시가 떨어지면 시트·확인을 닫는다(닫히면 useDialog 가 스크롤 잠금을 푼다).
 */
export function NavBar({ signedIn, isAdmin }: Props) {
  const tr = useT();
  const lang = useLang();
  const other = lang === "ko" ? "en" : "ko";
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [leave, setLeave] = useState<{ kind: LeaveKind; href: string } | null>(null);
  // 이동(시트의 로그아웃 → /login, 뒤로·앞으로, 응시 마감 → 결과)하면 둘 다 닫는다 — 렌더 중 상태 맞추기
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setMenuOpen(false);
    setLeave(null);
  }

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[data-confirm-leave]") : null;
      const kind = readGuard();
      if (!(a instanceof HTMLAnchorElement) || !kind || keepsPage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setMenuOpen(false);
      setLeave({ kind, href: a.getAttribute("href") ?? "/" });
    };
    // 풀이 표시가 떨어지면(마감·이미 제출 시트·결과 화면) 열린 확인·시트를 닫는다 — 응시 시트와 포커스 트랩이 겹치지 않게
    const watch = new MutationObserver(() => {
      if (readGuard()) return;
      setLeave(null);
      setMenuOpen(false);
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-leave-guard"] });
    // 가로로 돌려 md 이상이 되면 [메뉴] 버튼이 사라지므로 시트도 닫는다
    const wide = window.matchMedia("(min-width: 768px)");
    const onWide = () => wide.matches && setMenuOpen(false);
    window.addEventListener("click", onClick, true);
    wide.addEventListener("change", onWide);
    return () => {
      window.removeEventListener("click", onClick, true);
      wide.removeEventListener("change", onWide);
      watch.disconnect();
    };
  }, []);

  const current = (href: string) => (pathname === href ? ("page" as const) : undefined);
  const langForm = (children: ReactNode, className: string) => (
    <form action={setLangAction.bind(null, other)}>
      <button className={className} type="submit" aria-label={`${tr("nav.language")} ${tr("lang.toggle")}`} title={other === "en" ? "Switch to English" : "한국어로 보기"}>
        {children}
      </button>
    </form>
  );
  const close = () => setMenuOpen(false);
  const links: { href: string; label: string }[] = signedIn
    ? [
        { href: "/", label: tr("nav.subjects") },
        { href: "/saved", label: tr("nav.saved") },
        { href: "/notes", label: tr("nav.notes") },
        { href: "/board", label: tr("nav.board") },
        ...(isAdmin ? [{ href: "/admin", label: tr("nav.admin") }] : []),
        { href: "/account", label: tr("nav.account") },
      ]
    : [{ href: "/", label: tr("nav.subjects") }];

  return (
    <header className="sticky top-0 z-20 border-b border-border/70 bg-card/90 supports-[backdrop-filter]:bg-card/60 dark:bg-card/85 dark:supports-[backdrop-filter]:bg-card/85 shadow-[inset_0_1px_0_rgb(255_255_255/0.5)] dark:shadow-none backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-1.5 md:py-3">
        <Link href="/" {...GUARD} className="inline-flex h-11 md:h-auto shrink-0 items-center whitespace-nowrap text-lg font-bold tracking-tight">
          MCQuiz
        </Link>
        <nav className="hidden min-w-0 items-center gap-1 overflow-x-auto text-sm [scrollbar-width:none] md:flex">
          {signedIn ? (
            <>
              {links.map((l) => (
                <Link key={l.href} href={l.href} {...GUARD} className="btn-ghost btn-sm">
                  {l.label}
                </Link>
              ))}
              <form action={signoutAction}>
                <button className="btn-secondary btn-sm" type="submit">
                  {tr("nav.logout")}
                </button>
              </form>
            </>
          ) : (
            <>
              <Link href="/login" {...GUARD} className="btn-ghost btn-sm">
                {tr("nav.login")}
              </Link>
              <Link href="/signup" {...GUARD} className="btn-primary btn-sm">
                {tr("nav.signup")}
              </Link>
            </>
          )}
          {langForm(
            <>
              <Icon d={ICON.lang} className="h-4 w-4" />
              {tr("lang.toggle")}
            </>,
            "btn-ghost btn-sm inline-flex items-center gap-1 font-bold",
          )}
        </nav>
        <nav className="flex min-w-0 items-center gap-0.5 md:hidden">
          {signedIn ? (
            (["saved", "notes", "account"] as const).map((k) => (
              <Link key={k} href={`/${k}`} {...GUARD} aria-current={current(`/${k}`)} className={TAB}>
                <Icon d={ICON[k]} stroke={2.4} />
                <span className={TAB_LABEL}>{tr(`nav.${k}`)}</span>
              </Link>
            ))
          ) : (
            <Link href="/login" {...GUARD} className={TAB}>
              <Icon d={ICON.login} stroke={2.4} />
              <span className={TAB_LABEL}>{tr("nav.login")}</span>
            </Link>
          )}
          {langForm(
            <>
              <Icon d={ICON.lang} stroke={2.4} />
              <span className={TAB_LABEL}>{tr("lang.toggle")}</span>
            </>,
            TAB,
          )}
          <button type="button" className={TAB} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            <Icon d={ICON.menu} stroke={2.4} />
            <span className={TAB_LABEL}>{tr("nav.menu")}</span>
          </button>
        </nav>
      </div>
      <Sheet open={menuOpen} onClose={close} labelledBy="nav-menu-title" role="dialog">
        <div className="mb-1 flex items-center justify-between">
          <h2 id="nav-menu-title" className="text-lg font-bold">
            {tr("nav.menu")}
          </h2>
          <button type="button" className="btn-ghost btn-sm min-h-11" onClick={close}>
            {tr("nav.menu_close")}
          </button>
        </div>
        <ul className="flex flex-col">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} {...GUARD} aria-current={current(l.href)} className={ROW} onClick={close}>
                {l.label}
              </Link>
            </li>
          ))}
          <li>
            {langForm(
              <>
                {tr("nav.language")}
                <span className="inline-flex items-center gap-1 text-accent">
                  <Icon d={ICON.lang} className="h-4 w-4" />
                  {tr("lang.toggle")}
                </span>
              </>,
              ROW,
            )}
          </li>
          {signedIn ? (
            <li className="mt-1 border-t border-border pt-1">
              <form action={signoutAction}>
                <button type="submit" className={ROW}>
                  {tr("nav.logout")}
                </button>
              </form>
            </li>
          ) : (
            <li className="mt-2 grid grid-cols-2 gap-2">
              <Link href="/login" {...GUARD} className="btn-secondary min-h-12" onClick={close}>
                {tr("nav.login")}
              </Link>
              <Link href="/signup" {...GUARD} className="btn-primary min-h-12" onClick={close}>
                {tr("nav.signup")}
              </Link>
            </li>
          )}
        </ul>
      </Sheet>
      <LeaveDialog leave={leave} signedIn={signedIn} onStay={() => setLeave(null)} />
    </header>
  );
}

/**
 * 아래 시트·확인 상자 공통 틀. 머리 줄의 backdrop-blur 가 fixed 의 기준이 되므로 body 로 꺼내 그린다.
 * 열린 동안 Esc·바탕 누름은 닫기, 포커스는 안에서만 돈다(useDialog). 다른 글쇠는 밖으로 내보내지 않는다 — 뒤의 풀이 단축키(1~9·←/→)가 눌리지 않게.
 */
function Sheet({ open, onClose, labelledBy, describedBy, role, firstRef, children }: { open: boolean; onClose: () => void; labelledBy: string; describedBy?: string; role: "dialog" | "alertdialog"; firstRef?: React.RefObject<HTMLElement | null>; children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const noFirst = useRef<HTMLElement>(null);
  useDialog(open, onClose, boxRef, firstRef ?? noFirst);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        // Tab 은 useDialog(document) 의 트랩으로. Esc 는 여기서 닫고, 나머지와 함께 밖(풀이 단축키·채팅 창 Esc)으로 내보내지 않는다
        if (e.key === "Tab") return;
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="flex max-h-[85dvh] w-full max-w-md flex-col gap-2 overflow-y-auto rounded-t-3xl border-t border-border bg-card px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lg outline-none sm:rounded-3xl sm:border sm:pb-4"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 풀던 화면을 떠나기 전 확인. 본문은 화면마다 저장되는 것만 말한다 (leave-guard.ts) */
function LeaveDialog({ leave, signedIn, onStay }: { leave: { kind: LeaveKind; href: string } | null; signedIn: boolean; onStay: () => void }) {
  const tr = useT();
  const stayRef = useRef<HTMLButtonElement>(null);
  const home = leave?.href === "/";
  const body = !leave ? null : leave.kind === "exam" ? tr("nav.leave.exam") : signedIn ? tr("nav.leave.quiz") : tr("nav.leave.quiz_guest");
  return (
    <Sheet open={!!leave} onClose={onStay} labelledBy="nav-leave-title" describedBy="nav-leave-desc" role="alertdialog" firstRef={stayRef}>
      <h2 id="nav-leave-title" className="break-words text-lg font-bold">
        {home ? tr("nav.leave.home_title") : tr("nav.leave.title")}
      </h2>
      <p id="nav-leave-desc" className="break-words text-sm leading-relaxed text-muted">
        {body}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button ref={stayRef} type="button" className="btn-secondary min-h-12" onClick={onStay}>
          {tr("nav.leave.stay")}
        </button>
        {leave && (
          <Link href={leave.href} className="btn-primary min-h-12" onClick={onStay}>
            {home ? tr("nav.leave.go_home") : tr("nav.leave.go")}
          </Link>
        )}
      </div>
    </Sheet>
  );
}
