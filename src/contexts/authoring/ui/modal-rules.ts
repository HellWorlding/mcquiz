/** 모달 접근성 규칙 — DOM 없이 시험할 수 있게 순수 함수로 둔다 (VariantButton 이 쓴다) */

/** 포커스 가능한 요소. 숨김 input(type=hidden)은 뺀다 */
export const FOCUSABLE =
  'button:not([disabled]),[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export type TabMove = "first" | "last" | "box" | null;

/**
 * Tab 을 눌렀을 때 포커스를 어디로 옮길지. null 이면 브라우저 기본 동작에 맡긴다.
 * count: 시트 안 포커스 가능한 요소 수, at: 현재 위치(0..count-1, 시트 밖·시트 자체·제목이면 -1)
 */
export function nextTabTarget(o: { count: number; at: number; shift: boolean }): TabMove {
  if (o.count === 0) return "box";
  const outside = o.at < 0;
  if (o.shift && (o.at === 0 || outside)) return "last";
  if (!o.shift && (o.at === o.count - 1 || outside)) return "first";
  return null;
}

type InertLike = { inert?: boolean };

/** keep 이외의 요소에 inert 를 걸고, 되돌리는 함수를 돌려준다. 원래 inert 였던 요소는 건드리지 않는다 */
export function inertOthers(all: Iterable<InertLike>, keep: InertLike): () => void {
  const changed: InertLike[] = [];
  for (const el of all) {
    if (el === keep || el.inert) continue;
    el.inert = true;
    changed.push(el);
  }
  return () => {
    for (const el of changed) el.inert = false;
  };
}

/** 저장 중에는 설정 입력을 잠근다 */
export const isFormLocked = (pending: boolean): boolean => pending;

/** 배경 스크롤 잠금. 되돌리는 함수를 돌려준다 */
export function lockScroll(style: { overflow: string }): () => void {
  const prev = style.overflow;
  style.overflow = "hidden";
  return () => {
    style.overflow = prev;
  };
}
