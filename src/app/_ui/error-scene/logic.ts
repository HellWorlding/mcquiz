/** 403 화면에 보일 계정: 아이디 앞 세 글자까지만, 도메인은 숨긴다. 전체 이메일은 보이지 않는다 */
export function maskEmail(email: string | null | undefined): string | null {
  const at = email?.indexOf("@") ?? -1;
  if (!email || at < 1) return null;
  const local = email.slice(0, at);
  return `${local.slice(0, 3)}${local.length > 3 ? "…" : ""}@…`;
}
