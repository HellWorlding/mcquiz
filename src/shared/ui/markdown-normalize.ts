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
const OPERATOR_ONLY = /^[≥≤<>=≠+\-×÷∪∩⋈]+$/;

/** 이스케이프되지 않은 `|` 로 칸을 나눈다 (앞뒤 `|` 제거, 칸은 trim) */
function cellsOf(row: string): string[] {
  const inner = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\") {
      cur += inner[i] + (inner[i + 1] ?? "");
      i++;
    } else if (inner[i] === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += inner[i];
  }
  out.push(cur.trim());
  return out;
}

/** `|x| ≥ |y|` 꼴: 연산자만 있는 칸의 **양쪽**에 비어 있지 않은 피연산자 칸이 있다 (`| + | 덧셈 |`, `| 덧셈 | + |` 같은 설명 행은 아님) */
function isAbsNotationRow(row: string): boolean {
  const cells = cellsOf(row);
  for (let i = 1; i < cells.length - 1; i++) if (OPERATOR_ONLY.test(cells[i]) && cells[i - 1] !== "" && cells[i + 1] !== "") return true;
  return false;
} // 목록 항목 안(4칸 이상 들여쓴) 울타리도 코드 범위로 본다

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
    // `|x| ≥ |y|`, `|a| + |b|` 같은 절댓값·연산자 표기는 표가 아니다: 어느 줄이든 "피연산자 칸 다음에 연산자만 있는 칸" 이 있으면
    // 묶음 전체를 보정하지 않는다. `| + | 덧셈 |` 처럼 연산자가 첫 칸인 연산자 설명 행은 표로 본다
    const mathy = run.some(isAbsNotationRow);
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
