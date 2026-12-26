/**
 * 단원(강) 번호 규칙. knowledge 의 domain/toc.ts 에 같은 규칙이 복사돼 있다 (domain 은 다른 컨텍스트를 import 하지 않는다).
 * 두 쪽이 어긋나지 않는지는 knowledge/application/unit-no-parity.test.ts 가 같은 입력표로 확인한다.
 */

/**
 * 표지(강·part·lesson…) 앞뒤의 숫자 (캡처 그룹 1개). 1~3자리이고 더 긴 숫자의 일부("2022"의 "202")만 아니면 번호다.
 * 표지가 있으면 뒤에 개정·년이 와도 번호다: "Part 2 개정 교육과정" → 2, "Lesson 4 개정 사항" → 4.
 */
export const UNIT_NO_MARKED = String.raw`(?<!\d)(\d{1,3})(?!\d)`;

/**
 * 표지 없는 숫자 (캡처 그룹 1개). 위 규칙에 더해, 두세 자리 숫자 뒤에 개정·년·학년도가 붙으면 연도다:
 * "15 개정", "22년", "24학년도" 는 번호가 아니다. 한 자리("1 개정 교육과정")는 연도 약칭이 아니므로 번호로 본다.
 * "15. 개정 사항" 처럼 점·괄호가 먼저 오면 번호 머리이므로 그대로 번호로 읽는다.
 */
export const UNIT_NO = String.raw`(?<!\d)(\d(?!\d)|\d{2,3}(?!\d|\s*(?:개정|년|학년도)))`;

const ANY_UNIT_NO = new RegExp(UNIT_NO, "g");
/** 연도 꼴: 4자리 19xx·20xx, 또는 두세 자리 + 개정·년·학년도 ("15 개정", "22년", "24학년도") */
const YEAR_LIKE = /(?<!\d)(?:19|20)\d{2}(?!\d)|(?<!\d)\d{2,3}\s*(?:개정|년|학년도)/;

/** 문자열 안의 단원 번호 후보(연도 아닌 1~3자리 숫자)들 */
export const unitNoCandidates = (s: string): number[] => [...s.matchAll(ANY_UNIT_NO)].map((m) => +m[1]);

/** 연도 꼴이 들어 있는가. 들어 있으면 표지 없는 숫자는 월·학기·판일 수 있어 번호로 짐작하지 않는다 */
export const hasYearLike = (s: string): boolean => YEAR_LIKE.test(s);

/**
 * 표지 없이 숫자만으로 짐작하는 번호: 연도 꼴이 없고 후보가 정확히 하나일 때만 그 숫자.
 * "2024년 6월 모의평가", "2023 1학기 기말", "2024-06 기출" 은 null (6·1 은 월·학기다).
 */
export function soleUnitNo(s: string): number | null {
  if (hasYearLike(s)) return null;
  const nums = unitNoCandidates(s);
  return nums.length === 1 ? nums[0] : null;
}
