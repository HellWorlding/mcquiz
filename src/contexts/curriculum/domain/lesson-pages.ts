/** 레슨 본문을 읽는 단위(쪽)로 나눈다 (순수). 쪽 수는 learning.lesson_progress.page_count 와 같은 값이며 500 을 넘을 수 없다 */
export const LESSON_MAX_PAGES = 500;
export const PAGE_BREAK = "<!-- page -->";

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const H2 = /^##(?!#)[ \t]+\S/;

/**
 * 쪽 나누기: `## ` 제목 줄마다 새 쪽이 시작되고(제목은 새 쪽에 들어간다), `<!-- page -->` 줄은 거기서 쪽을 끊는다(표시 줄은 버린다).
 * 코드 울타리(``` · ~~~) 안은 해석하지 않는다. 비어 있는 쪽은 버리고, 본문이 비면 빈 쪽 하나를 돌려준다.
 */
export function lessonPages(bodyMd: string): string[] {
  const pages: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = cur.join("\n").trim();
    if (text) pages.push(text);
    cur = [];
  };
  for (const line of bodyMd.replace(/\r\n?/g, "\n").split("\n")) {
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
      cur.push(line);
      continue;
    }
    if (fence === null) {
      if (line.trim() === PAGE_BREAK) {
        flush();
        continue;
      }
      if (H2.test(line)) flush();
    }
    cur.push(line);
  }
  flush();
  return pages.length ? pages : [""];
}

export const lessonPageCount = (bodyMd: string): number => lessonPages(bodyMd).length;
