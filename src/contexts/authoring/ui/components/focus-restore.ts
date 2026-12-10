/**
 * 저장이 끝난 뒤 포커스를 저장 직전 요소로 되돌릴지.
 * 되돌린다: 포커스가 없거나(null) body 로 떨어졌거나, 저장 직전 요소 자신이 그대로 activeElement 인 경우(disabled 였던 요소를 남겨 두는 브라우저).
 * 되돌리지 않는다: 사용자가 저장 중 다른 요소로 옮긴 경우, 되돌릴 요소가 없는 경우.
 */
export function shouldRestoreFocus(active: unknown, body: unknown, saved: unknown): boolean {
  if (!saved) return false;
  return !active || active === body || active === saved;
}
