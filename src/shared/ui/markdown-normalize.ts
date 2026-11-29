/**
 * 마크다운 렌더 전 전처리 (순수 함수).
 *
 * 운영 문항에는 머리 구분선(`|---|`) 없이 `| a | b |` 줄만 이어 쓴 표가 있다.
 * GFM 은 구분선이 있어야 표로 읽으므로, 파이프 줄이 2줄 이상 이어지고 둘째 줄이 구분선이 아니면
 * 첫 줄 뒤에 열 개수만큼 `|---|` 를 넣는다. 표 앞뒤가 문단에 붙어 있으면 빈 줄을 넣어 떼어 낸다.
 * 코드 울타리(``` · ~~~, 목록 안처럼 들여쓴 것 포함) 안과 4칸 이상 들여쓴 줄(들여쓴 코드 블록)은 건드리지 않는다.
 */

const PIPE_ROW = /^ {0,3}\|.*\|\s*$/; // 4칸 이상 들여쓴 파이프 줄은 들여쓴 코드 블록일 수 있어 보정하지 않는다
const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const MATH_CELL = /\|\s*[≥≤<>=≠+\-×÷∪∩⋈]+\s*\|/; // 목록 항목 안(4칸 이상 들여쓴) 울타리도 코드 범위로 본다

/** `| a | b \| c |` → 2 (이스케이프된 `\|` 는 칸 구분이 아니다) */
export function countCells(row: string): number {
  const inner = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  let n = 1;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\") i++;
    else if (inner[i] === "|") n++;
  }
  return n;
}

export function normalizeLooseTables(text: string): string {
  if (!text.includes("|")) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      out.push(line);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      i++;
      continue;
    }
    if (f) {
      fence = f[1];
      out.push(line);
      i++;
      continue;
    }
    if (!PIPE_ROW.test(line)) {
      out.push(line);
      i++;
      continue;
    }
    // 파이프 줄 묶음
    let j = i;
    while (j < lines.length && PIPE_ROW.test(lines[j])) j++;
    const run = lines.slice(i, j);
    // `|x| ≥ |y|` 같은 절댓값·연산자 표기는 표가 아니다: **머리 줄**에 연산자만 있는 칸이 있으면 보정하지 않는다
    // (본문 줄의 `| + | 덧셈 |` 같은 연산자 설명 표는 머리 줄이 글자라 정상 보정된다)
    const mathy = MATH_CELL.test(run[0]);
    const loose = !mathy && run.length >= 2 && !DELIMITER_ROW.test(run[1]);
    const proper = run.length >= 2 && DELIMITER_ROW.test(run[1]);
    if (loose || proper) {
      if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
      if (loose) {
        // 구분선 칸 수는 묶음에서 가장 많은 칸 수로: GFM 은 머리보다 많은 칸을 버리므로 첫 줄 기준이면 내용이 사라진다
        const indent = /^\s*/.exec(run[0])?.[0] ?? "";
        const cells = Math.max(...run.map(countCells));
        const head = countCells(run[0]) < cells ? `${run[0].trimEnd().replace(/\s*\|\s*$/, "")} |${" |".repeat(cells - countCells(run[0]))}` : run[0];
        out.push(head, `${indent}|${" --- |".repeat(cells)}`, ...run.slice(1));
      } else {
        out.push(...run);
      }
      if (j < lines.length && lines[j].trim() !== "") out.push("");
    } else {
      out.push(...run);
    }
    i = j;
  }
  return out.join("\n");
}
