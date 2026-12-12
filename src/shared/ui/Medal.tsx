/** 수료 메달(정적 SVG): 금빛 원 + 리본 + 체크. 부모가 크기를 정한다 (size-full) */
export function Medal() {
  return (
    <svg viewBox="0 0 56 56" className="size-full" aria-hidden="true">
      <path d="M17 36 L11 54 L21 49 L27 55 L30 38 Z" className="fill-bad" />
      <path d="M39 36 L45 54 L35 49 L29 55 L26 38 Z" className="fill-accent" />
      <circle cx="28" cy="26" r="23" className="fill-warn" />
      <circle cx="28" cy="26" r="17" className="fill-warn-soft" />
      <path d="M19 26.5 L25.5 33 L37.5 19.5" fill="none" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-warn" />
    </svg>
  );
}
