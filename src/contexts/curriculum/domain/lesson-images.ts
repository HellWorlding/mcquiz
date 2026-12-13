import { err, ok, type Result } from "@/shared/result";

/** 레슨 그림 (순수). 본문은 `![설명](mcq-image:<과목 id>/<파일>.<확장자>)` 로 비공개 버킷의 그림을 가리키고, 외부 그림 주소는 그리지 않는다 */
export const IMAGE_BUCKET = "lesson-images";
export const IMAGE_REF_PREFIX = "mcq-image:";
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** 서명 주소 유효 시간(초): 10분 */
export const IMAGE_URL_TTL_SECONDS = 600;

const EXT_BY_MIME: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export const IMAGE_MIMES = Object.keys(EXT_BY_MIME);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PATH = new RegExp(`^(${UUID})/[A-Za-z0-9_-]{1,64}\\.(?:png|jpg|webp|gif)$`);
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const MD_IMAGE = /!\[[^\]]*\]\(\s*([^)\s]*)[^)]*\)/y;
const HTML_IMG = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/**
 * `![` 로 시작하는 그림 문법을 왼쪽부터 찾는다 (선형 시간). `re` 는 sticky(y) 정규식이다.
 * 정규식을 `![` 마다 새로 훑으면 닫는 `]`·`)` 가 없는 `![` 반복에서 시작점마다 끝까지 다시 읽는다(제곱 시간).
 * 여기서는 닫는 `]` 가 없으면 멈추고, 한 시작점이 실패하면 같은 `]` 를 쓰는 다음 시작점도 실패하므로 그 `]` 뒤로 건너뛴다.
 * needParen: 매치가 `)` 를 요구하면 true — 마지막 `)` 뒤의 시작점은 볼 필요가 없다
 */
export function scanImages(text: string, re: RegExp, needParen: boolean): RegExpExecArray[] {
  const out: RegExpExecArray[] = [];
  const lastParen = needParen ? text.lastIndexOf(")") : Infinity;
  let pos = 0;
  for (;;) {
    const i = text.indexOf("![", pos);
    if (i < 0) break;
    const close = text.indexOf("]", i + 2);
    if (close < 0 || close > lastParen) break;
    re.lastIndex = i;
    const m = re.exec(text);
    if (m) {
      out.push(m);
      pos = i + Math.max(m[0].length, 2);
    } else pos = close + 1;
  }
  return out;
}

/** `mcq-image:<경로>` 에서 경로를 꺼낸다. 형식(과목 id 폴더 한 단계 + 안전한 파일명 + 허용 확장자)이 아니면 null */
export function imagePathOf(src: string): string | null {
  const s = src.trim();
  if (!s.startsWith(IMAGE_REF_PREFIX)) return null;
  const path = s.slice(IMAGE_REF_PREFIX.length);
  return PATH.test(path) ? path : null;
}

export const imageRefOf = (path: string): string => IMAGE_REF_PREFIX + path;

/** 코드 울타리·인라인 코드를 비우고 남은 글만 돌려준다 */
function stripCode(md: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
      continue;
    }
    if (fence === null) out.push(line.replace(/`[^`]*`/g, ""));
  }
  return out.join("\n");
}

/**
 * 본문의 그림 참조를 모은다. paths = 서명할 수 있는 `mcq-image:` 경로(중복 없음, 등장 순서), blocked = 그리지 않을 주소(외부 http(s)·data·상대 경로·형식 틀린 참조).
 * 코드 안의 예시는 보지 않는다
 */
export function extractImageRefs(bodyMd: string): { paths: string[]; blocked: string[] } {
  const text = stripCode(bodyMd);
  const srcs: string[] = [];
  for (const m of scanImages(text, MD_IMAGE, true)) srcs.push(m[1]);
  for (const m of text.matchAll(HTML_IMG)) srcs.push(m[1] ?? m[2] ?? m[3] ?? "");
  const paths: string[] = [];
  const blocked: string[] = [];
  for (const src of srcs) {
    const p = imagePathOf(src);
    if (p) {
      if (!paths.includes(p)) paths.push(p);
    } else if (!blocked.includes(src)) blocked.push(src);
  }
  return { paths, blocked };
}

/** 이 과목 폴더의 경로만 서명 대상으로 남긴다 (남의 과목 그림 참조는 서명하지 않는다) */
export function refsForSubject(paths: string[], subjectId: string): { paths: string[]; foreign: string[] } {
  const own: string[] = [];
  const foreign: string[] = [];
  for (const p of paths) (p.startsWith(`${subjectId}/`) ? own : foreign).push(p);
  return { paths: own, foreign };
}

export type ImageUploadPlan = { path: string; ref: string; mime: string };

/** 올리기 계획: MIME·크기를 검사하고 `<과목 id>/<새 id>.<확장자>` 경로를 정한다. 파일 이름은 사용자 입력을 쓰지 않는다 */
export function planImageUpload(input: { subjectId: string; mime: string; size: number }, newId: () => string): Result<ImageUploadPlan> {
  if (!new RegExp(`^${UUID}$`).test(input.subjectId)) return err("과목을 찾을 수 없습니다.");
  const ext = EXT_BY_MIME[input.mime];
  if (!ext) return err("PNG·JPEG·WebP·GIF 그림만 올릴 수 있습니다.");
  if (!Number.isFinite(input.size) || input.size <= 0) return err("빈 파일은 올릴 수 없습니다.");
  if (input.size > IMAGE_MAX_BYTES) return err("그림은 2MB 까지 올릴 수 있습니다.");
  const path = `${input.subjectId}/${newId()}.${ext}`;
  return ok({ path, ref: imageRefOf(path), mime: input.mime });
}
