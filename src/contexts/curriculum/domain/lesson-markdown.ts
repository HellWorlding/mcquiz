import { imagePathOf, scanImages } from "./lesson-images";

/**
 * 레슨 본문을 그리기 전에 그림을 바꾼다 (순수). 렌더 계약:
 * - 그림은 `![…](mcq-image:경로)` 만 그리고, src 는 오직 서명 URL 맵(urls[경로], lessonPageImages 의 결과)에서만 가져온다
 * - 맵에 없거나(blocked·unavailable) 외부 http(s)·data:·javascript:·대문자 MCQ-IMAGE:·참조형 그림은 자리 표시(글자)로 바꾼다
 * - 원시 HTML(<img> 등)은 렌더러가 해석하지 않고 글자로 남긴다
 * 코드 울타리(``` · ~~~) 안은 건드리지 않는다.
 */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
// ![alt](주소 "제목") — alt·주소에 줄바꿈이 끼어도 한 그림으로 본다. 주소 안은 짝 맞는 괄호 한 겹까지. 그리고 ![alt][참조] · ![alt]
const IMAGE = /!\[([^\]]*)\](?:\(((?:[^()]|\([^()]*\))*)\)|\[[^\]]*\])?/y;

/** 마크다운 문법으로 읽히지 않게 글자를 이스케이프한다 */
const escapeMd = (s: string): string => s.replace(/[\\`*_{}[\]<>()#+\-.!|~$&]/g, "\\$&");

/** placeholder(alt) 가 돌려준 글자를 그대로(마크다운으로 해석되지 않게) 보이도록 그림 자리에 넣는다. 코드 울타리 밖 글 전체를 한 덩어리로 본다(줄 단위가 아니다) */
export function replaceImages(md: string, placeholder: (alt: string) => string, urls?: Readonly<Record<string, string>>): string {
  const swap = (block: string): string => {
    if (!block.includes("![")) return block;
    // 선형 시간 탐색(scanImages) — 닫히지 않은 `![` 를 수만 번 되풀이해도 오래 걸리지 않는다
    let res = "";
    let at = 0;
    for (const m of scanImages(block, IMAGE, false)) {
      const alt = m[1];
      const inner = m[2];
      const flat = alt.replace(/\s+/g, " ").trim();
      const path = inner === undefined ? null : imagePathOf(inner.trim().split(/\s+/)[0] ?? "");
      const url = path && urls && Object.hasOwn(urls, path) ? urls[path] : null;
      res += block.slice(at, m.index);
      res += url ? `![${flat.replace(/[\\[\]]/g, "\\$&")}](<${url.replace(/[<>\s]/g, encodeURIComponent)}>)` : `*${escapeMd(placeholder(flat))}*`;
      at = m.index + m[0].length;
    }
    return res + block.slice(at);
  };
  const out: string[] = [];
  let buf: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (buf.length) out.push(swap(buf.join("\n")));
    buf = [];
  };
  for (const line of md.split("\n")) {
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) {
        flush();
        fence = f[1][0];
      } else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
      out.push(line);
      continue;
    }
    if (fence !== null) out.push(line);
    else buf.push(line);
  }
  flush();
  return out.join("\n");
}
