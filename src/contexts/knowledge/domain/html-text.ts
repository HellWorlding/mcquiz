/**
 * 사용자 업로드 전용 html → 평문 (선형 시간).
 * 기존 htmlToText(관리자 등록 경로)는 `[\s\S]*?` 정규식이라 닫히지 않는 태그 반복에서 이차 시간이 된다.
 * 여기서는 입력을 앞에서 뒤로 한 번만 훑는다: 닫는 기호(`>`·`-->`·`</script`)를 못 찾으면 더 찾지 않고 거기서 끝낸다(남은 부분은 글, 열린 주석·script 는 버림).
 * 제목은 `#` 로 남기고(heading 경로), script·style·nav·footer·noscript·svg 블록은 통째로 버린다.
 */

const SKIP_BLOCKS = new Set(["script", "style", "nav", "footer", "noscript", "svg"]);
const BLOCK_END = new Set(["p", "div", "li", "ul", "ol", "tr", "table", "blockquote", "section", "article"]);

const isLetter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isNameChar = (c: number) => isLetter(c) || (c >= 48 && c <= 57);

/** html[i] 가 '<' 일 때 태그 이름(소문자, 최대 12자)과 닫는 태그 여부, 이름이 끝난 위치 */
function readTagName(html: string, i: number): { name: string; closing: boolean; end: number } | null {
  let p = i + 1;
  const closing = html.charCodeAt(p) === 47; // '/'
  if (closing) p++;
  const start = p;
  if (!isLetter(html.charCodeAt(p))) return null;
  while (p < html.length && isNameChar(html.charCodeAt(p)) && p - start < 12) p++;
  return { name: html.slice(start, p).toLowerCase(), closing, end: p };
}

/** from 이후 `</name` (대소문자 무시) 의 '<' 위치. 선형 한 번 훑기. 없으면 -1 */
function findClose(html: string, from: number, name: string): number {
  let p = html.indexOf("</", from);
  while (p !== -1) {
    if (html.slice(p + 2, p + 2 + name.length).toLowerCase() === name) {
      const next = html.charCodeAt(p + 2 + name.length);
      if (!isNameChar(next)) return p;
    }
    p = html.indexOf("</", p + 2);
  }
  return -1;
}

const HEADING_OPEN = ["", ...[1, 2, 3, 4, 5, 6].map((k) => `\n\n${"#".repeat(k)} `)];

const TAG_START = /<(?=[a-zA-Z/!?])/g;

const ENTITY = /&(#\d{1,7}|#x[0-9a-f]{1,6}|nbsp|amp|lt|gt|quot|apos);/gi;
const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(ENTITY, (m, body: string) => {
    const k = body.toLowerCase();
    if (k[0] !== "#") return NAMED[k];
    const cp = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "";
  });
}

export function htmlToTextLinear(html: string): string {
  const out: string[] = [];
  const n = html.length;
  let i = 0;
  let textFrom = 0;
  // 줄바꿈·제목 표시는 다음 글이 나올 때 내보낸다(표시만 줄줄이 이어지는 입력이 조각을 수백만 개 만들지 않게). 길이는 16자 안팎으로 묶는다
  let pending = "";
  const mark = (piece: string) => {
    pending = pending.length < 16 ? pending + piece : piece;
  };
  const flush = (to: number) => {
    if (to <= textFrom) return;
    if (pending) {
      out.push(pending);
      pending = "";
    }
    out.push(html.slice(textFrom, to));
  };

  while (i < n) {
    // 태그가 시작될 수 있는 '<' (뒤가 영문·/·!·?) 만 정규식으로 건너뛰며 찾는다
    TAG_START.lastIndex = i;
    const found = TAG_START.exec(html);
    if (!found) break;
    const lt = found.index;
    const next = html.charCodeAt(lt + 1);
    if (next === 33 && html.startsWith("<!--", lt)) {
      flush(lt);
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) {
        textFrom = i = n; // 닫히지 않은 주석: 나머지는 버린다
        break;
      }
      textFrom = i = end + 3;
      continue;
    }
    const tag = isLetter(next) || next === 47 ? readTagName(html, lt) : null;
    if (tag === null && next !== 33 && next !== 63) {
      i = lt + 1; // "</" 뒤가 영문이 아님 등: 태그가 아니다
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break; // 이 뒤로는 '>' 가 없으니 태그가 완성될 수 없다. 나머지는 글
    
    flush(lt);
    textFrom = i = gt + 1;
    if (!tag) continue;
    const { name, closing } = tag;
    if (!closing && SKIP_BLOCKS.has(name) && html.charCodeAt(gt - 1) !== 47) {
      const close = findClose(html, gt + 1, name);
      if (close === -1) {
        textFrom = i = n; // 닫히지 않은 script 등: 나머지는 버린다
        break;
      }
      const closeGt = html.indexOf(">", close);
      textFrom = i = closeGt === -1 ? n : closeGt + 1;
      continue;
    }
    if (name.length === 2 && name[0] === "h" && name[1] >= "1" && name[1] <= "6") {
      mark(closing ? "\n\n" : HEADING_OPEN[+name[1]]);
    } else if (!closing && name === "li") mark("\n- ");
    else if (!closing && name === "br") mark("\n");
    else if (closing && BLOCK_END.has(name)) mark("\n\n");
    else if (closing && (name === "td" || name === "th")) mark(" \t");
  }
  flush(n);

  // 줄마다 공백 접기·줄 끝 공백 제거·빈 줄 접기. 줄 배열을 만들지 않는 정규식(모두 선형)
  return decodeEntities(out.join(""))
    .replace(/[ \t]+/g, " ")
    .replace(/ +(?=\n)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
