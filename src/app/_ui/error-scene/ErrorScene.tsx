import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

/**
 * 큰 숫자·제목 글꼴 Black Han Sans(OFL, 저작권·라이선스는 글꼴 파일의 name 표에 남아 있다). 오류 화면 제목·숫자에 쓰는 글자만 담은
 * 8.6KB 파일(public/fonts, 담은 글자는 display-glyphs.ts)을 이 화면이 그려질 때만 받는다. next/font 로 두면 글꼴 CSS 가 오류 경계를 따라
 * 모든 페이지 머리에 미리 받기로 실려서(2026-12-30 측정, 43KB) @font-face 를 화면 안의 <style> 로 둔다. 받는 동안·오프라인에는 대체 글꼴(swap)
 */
const FONT_FACE = `@font-face{font-family:"Error Display";src:url(/fonts/error-display-v1.woff2) format("woff2");font-display:swap}`;
const DISPLAY: CSSProperties = { fontFamily: '"Error Display", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif' };

export type SceneKind = "404" | "401" | "403" | "500" | "503" | "504";

/**
 * 오류마다 색 한 벌 (2026-12-29 그림판 시안). accent: 숫자·채운 버튼(흰 글자 4.5:1 이상), tint: 그림판 바탕.
 * 어두운 화면: 그림판은 어둡게, 숫자는 밝게(어두운 바탕 위 7:1 이상). 버튼은 흰 글자라 그대로 둔다.
 */
const TONES: Record<SceneKind, { accent: string; tint: string; tintDark: string; inkDark: string }> = {
  "404": { accent: "#2563eb", tint: "#e8f0fe", tintDark: "#16233d", inkDark: "#93c5fd" },
  "401": { accent: "#4f46e5", tint: "#eef0ff", tintDark: "#1e1b4b", inkDark: "#a5b4fc" },
  "403": { accent: "#b45309", tint: "#fef3c7", tintDark: "#3b2a0a", inkDark: "#fcd34d" },
  "500": { accent: "#b91c1c", tint: "#fdecec", tintDark: "#3b1414", inkDark: "#fca5a5" },
  "503": { accent: "#0f766e", tint: "#e3f5f2", tintDark: "#0f2e2b", inkDark: "#5eead4" },
  "504": { accent: "#6d28d9", tint: "#f1ecfe", tintDark: "#2a1a4a", inkDark: "#c4b5fd" },
};

/** 화면의 버튼 하나: 주소(hard 면 전체 새로 열기), 누르기, 또는 폼(서버 액션, 또는 주소로 GET — fields 를 검색어로 싣는다) */
export type SceneAction =
  | { label: string; href: string; hard?: boolean }
  | { label: string; onClick: () => void }
  | { label: string; form: string | ((formData: FormData) => void | Promise<void>); fields?: ReactNode };

/** 웹 시안의 "자주 가는 곳" (넓은 화면에서만) */
const SHORTCUTS = [
  ["/learn/practice", "문제 풀기"],
  ["/learn/roadmap", "로드맵"],
  ["/saved", "저장함"],
  ["/weak", "약점 다시 풀기"],
] as const;

const BUTTON = "min-h-12 w-full md:w-auto md:px-7";

function ActionButton({ action, className }: { action: SceneAction; className: string }) {
  const cls = `${className} ${BUTTON}`;
  if ("onClick" in action)
    return (
      <button type="button" className={cls} onClick={action.onClick}>
        {action.label}
      </button>
    );
  if ("form" in action)
    return (
      <form action={action.form} className="contents">
        {action.fields}
        <button type="submit" className={cls}>
          {action.label}
        </button>
      </form>
    );
  return action.hard ? (
    <a href={action.href} className={cls}>
      {action.label}
    </a>
  ) : (
    <Link href={action.href} className={cls}>
      {action.label}
    </Link>
  );
}

/**
 * 전체 화면 오류 한 벌 (404·401·403·500·503·504). 휴대폰: 그림판(숫자+그림) 아래 제목·설명·버튼 둘.
 * 넓은 화면(md~): 왼쪽에 숫자·제목·설명·버튼 줄, 오른쪽에 그림판. 숫자는 꾸밈이라 화면 읽기에는 제목 앞에 숨겨 둔 번호로 읽힌다.
 */
export function ErrorScene({
  kind,
  number = kind,
  title,
  body,
  primary,
  secondary,
  footnote,
  shortcuts = false,
  art,
  children,
}: {
  kind: SceneKind;
  number?: string;
  title: string;
  body: string;
  primary: SceneAction;
  secondary?: SceneAction;
  footnote?: ReactNode;
  shortcuts?: boolean;
  /** 그림판의 그림. 오류 경계(error·global-error·504 덮개)는 바로 그린 것(SceneWithArt), 404·403·401 은 뒤에 받는 것(LazySceneArt) */
  art?: ReactNode;
  /** 설명과 버튼 사이에 넣을 것 (503 의 남은 시간 막대 등) */
  children?: ReactNode;
}) {
  const tone = TONES[kind];
  const vars = { "--es-accent": tone.accent, "--es-tint": tone.tint, "--es-tint-dark": tone.tintDark, "--es-ink-dark": tone.inkDark } as CSSProperties;
  const num = "leading-none tracking-wide text-(--es-accent) dark:text-(--es-ink-dark)";
  return (
    <section style={vars} className="mx-auto flex w-full max-w-md flex-col gap-6 py-2 md:max-w-none md:flex-row-reverse md:items-center md:gap-10 md:py-8">
      <div className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-(--es-tint) px-4 py-8 md:aspect-square md:w-80 md:shrink-0 dark:bg-(--es-tint-dark)">
        <style href="error-display-font" precedence="default">
          {FONT_FACE}
        </style>
        <p aria-hidden="true" style={DISPLAY} className={`${num} text-8xl md:hidden`}>
          {number}
        </p>
        {art}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <p aria-hidden="true" style={DISPLAY} className={`${num} hidden text-[120px] md:block`}>
          {number}
        </p>
        <h1 style={DISPLAY} className="text-[27px] leading-snug md:text-4xl">
          <span className="sr-only">{number} </span>
          {title}
        </h1>
        <p className="text-[15px] leading-relaxed text-muted md:max-w-md md:text-[17px]">{body}</p>
        {children}
        <div className="mt-2 flex flex-col gap-3 md:flex-row">
          <ActionButton action={primary} className="btn-primary bg-(--es-accent) font-bold" />
          {secondary && <ActionButton action={secondary} className="btn-secondary" />}
        </div>
        {shortcuts && (
          <nav aria-label="자주 가는 곳" className="mt-4 hidden flex-col gap-2 md:flex">
            <span className="text-xs tracking-wide text-muted">자주 가는 곳</span>
            <div className="flex flex-wrap gap-2">
              {SHORTCUTS.map(([href, label]) => (
                <Link key={href} href={href} className="inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-4 text-sm font-semibold hover:bg-accent-soft/40">
                  {label}
                </Link>
              ))}
            </div>
          </nav>
        )}
        {footnote && <div className="break-anywhere mt-2 text-center text-xs text-muted md:text-left">{footnote}</div>}
      </div>
    </section>
  );
}
