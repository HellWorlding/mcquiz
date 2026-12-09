/** 사유 코드를 가진 실패. error 는 사용자에게 보일 한국어 문장 */
export type AuthoringFailure<Code extends string> = { ok: false; code: Code; error: string };
export const failure = <Code extends string>(code: Code, error: string): AuthoringFailure<Code> => ({ ok: false, code, error });
