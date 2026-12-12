/**
 * 레슨 본문을 그리기 전에 그림을 자리 표시로 바꾼다 (순수). 레슨 본문의 그림은 `mcq-image:` 참조(비공개 버킷)뿐이고,
 * 외부 주소 그림은 막는다(추적·유출 방지). 그림 서명 URL 연결은 레슨 그림 조각이 맡는다 — 그 전까지는 모든 그림을 글자로 둔다.
 * 코드 울타리(``` · ~~~) 안은 건드리지 않는다.
 */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
// ![alt](주소 "제목") — 주소 안의 짝 맞는 괄호 한 겹까지, 그리고 ![alt][참조] · ![alt]
const IMAGE = /!\[([^\]\n]*)\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])?/g;

/** 마크다운 문법으로 읽히지 않게 글자를 이스케이프한다 */
const escapeMd = (s: string): string => s.replace(/[\\`*_{}[\]<>()#+\-.!|~$&]/g, "\\$&");

/** placeholder(alt) 가 돌려준 글자를 그대로(마크다운으로 해석되지 않게) 보이도록 그림 자리에 넣는다 */
export function replaceImages(md: string, placeholder: (alt: string) => string): string {
  let fence: string | null = null;
  return md
    .split("\n")
    .map((line) => {
      const f = FENCE.exec(line);
      if (f) {
        if (fence === null) fence = f[1][0];
        else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
        return line;
      }
      if (fence !== null || !line.includes("![")) return line;
      return line.replace(IMAGE, (_m, alt: string) => `*${escapeMd(placeholder(alt.trim()))}*`);
    })
    .join("\n");
}
