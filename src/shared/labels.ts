/** 화면에 보여 줄 한국어 라벨 (DB 에는 영어 코드로 저장) */
export const DIFFICULTY_LABELS: Record<string, string> = {
  easy: "하",
  medium: "중",
  hard: "상",
  very_hard: "최상",
};
export const DIFFICULTIES = ["easy", "medium", "hard", "very_hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const TRAP_LABELS: Record<string, string> = {
  concept_swap: "개념 바꿔치기",
  number_change: "숫자 변경",
  scope_change: "범위 확대·축소",
  subject_change: "주체 변경",
  modality_change: "할 수 있다↔해야 한다",
  partial_truth: "절반만 맞음",
  reversal: "순서·관계 뒤집기",
  stage_mixup: "다른 단계 내용",
  law_article_mixup: "조항·법률 혼동",
  plausible_synonym: "비슷한 용어",
  missing_add_on: "빠뜨린 조건",
};
export const TRAP_TYPES = Object.keys(TRAP_LABELS);

/** 선지 해설의 "(정답)" 표시는 화면에서 숨긴다 (정답 선지는 색으로 구분) */
export const cleanExplanation = (text: string | null | undefined) =>
  // 줄바꿈·줄머리 들여쓰기는 남긴다 (마크다운 빈 줄·코드 울타리·들여쓴 코드가 깨지지 않게). 글자 사이 연속 공백만 하나로
  // 앞쪽은 빈 줄만 지우고 첫 줄의 들여쓰기(들여쓴 코드)는 남긴다. 뒤쪽은 전부 지운다
  text ? text.replace(/\(\s*정답\s*\)[ \t]*/g, "").replace(/(\S)[ \t]{2,}/g, "$1 ").replace(/^(?:[ \t]*\n)+/, "").trimEnd() : null;

export const DIFFICULTY_LABELS_EN: Record<string, string> = { easy: "easy", medium: "medium", hard: "hard", very_hard: "very hard" };
export const TRAP_LABELS_EN: Record<string, string> = {
  concept_swap: "concept swap",
  number_change: "number change",
  scope_change: "scope change",
  subject_change: "subject change",
  modality_change: "may ↔ must",
  partial_truth: "partly true",
  reversal: "reversed order/relation",
  stage_mixup: "wrong stage",
  law_article_mixup: "article/law mix-up",
  plausible_synonym: "look-alike term",
  missing_add_on: "missing condition",
};
export const difficultyLabel = (d: string | null | undefined, lang: "ko" | "en" = "ko") =>
  d ? ((lang === "en" ? DIFFICULTY_LABELS_EN[d] : DIFFICULTY_LABELS[d]) ?? d) : null;
export const trapLabel = (t: string, lang: "ko" | "en" = "ko") => (lang === "en" ? TRAP_LABELS_EN[t] : TRAP_LABELS[t]) ?? t;

/** 한글 단원(예: 예시 과목)은 "7번" / "1~20번", 영문 단원(TOEIC 등)은 "No. 7" / "No. 1–20" */
export const isKoreanTitle = (title: string | null | undefined) => /[가-힣]/.test(title ?? "");
export const qNoLabel = (ord: number, korean: boolean) => (korean ? `${ord}번` : `No. ${ord}`);
export const rangeLabel = (from: number, to: number, korean: boolean) => (korean ? `${from}~${to}번` : `No. ${from}–${to}`);

/** 단원 표시 이름: 한글 강의 단원은 "1강 - 기초", 번호만 있으면 "1. 제목", 아니면 제목 그대로 */
/** 단원 경로 라벨: 트리면 "Learning › Unit 1: …", 평면이면 "3강 - 기초". 모르면 null */
export function unitPathLabel(units: { id: string; no: number | null; title: string; parent_id: string | null }[], unitId: string | null): string | null {
  const u = units.find((x) => x.id === unitId);
  if (!u) return null;
  const parent = u.parent_id ? units.find((x) => x.parent_id === null ? x.id === u.parent_id : x.id === u.parent_id) : null;
  const own = unitLabel(u.no, u.title);
  return parent ? `${parent.title} › ${own}` : own;
}

/**
 * 제목이 자기 번호로 시작하는가("1.3 평가 지표", "Unit 7: Character") → 번호를 다시 붙이지 않는다.
 * 연도로 시작하는 제목("2019 개정 지침", "2024학년도 기출", "15 개정")의 숫자는 단원 번호가 아니다.
 */
export function titleHasOwnNumber(title: string): boolean {
  const t = title.trim();
  if (startsWithYear(t)) return false;
  return /^(\d|(unit|part|set|day|lesson|chapter)\s*\d)/i.test(t);
}

/** 제목이 연도로 시작하는가("2019 개정 지침", "2024학년도", "15 개정"). "2019.1 …" 처럼 뒤에 .숫자가 오면 자체 번호다 */
export function startsWithYear(title: string): boolean {
  return /^((19|20)\d{2}(?!\d|\.\d)|\d{2,3}\s*(개정|년|학년도))/.test(title.trim());
}

export function unitLabel(no: number | null | undefined, title: string): string {
  if (no === null || no === undefined) return title;
  if (titleHasOwnNumber(title)) return title;
  return isKoreanTitle(title) ? `${no}강 - ${title}` : `${no}. ${title}`;
}
