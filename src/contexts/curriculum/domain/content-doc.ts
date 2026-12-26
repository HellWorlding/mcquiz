/**
 * 콘텐츠 문서 공통 + 레슨 문서 (mcquiz-lesson v1, 순수). 이슈 #110 7절.
 *
 * MD:
 *   ---
 *   format: mcquiz-lesson v1      ← 선택 (있으면 일치해야 한다)
 *   subject_id: <uuid>            ← 선택 (API·도구 인자로도 줄 수 있다)
 *   unit_path: 3장 > 2절           ← 필수. 없는 단원이면 반입이 실패한다 (새 단원을 만들지 않는다)
 *   track: 초급                    ← 선택. 없으면 기본 트랙
 *   title: 레슨 제목               ← 필수
 *   status: published              ← 선택 (draft | published, 기본 published)
 *   ---
 *   본문 마크다운. 쪽은 `## ` 제목 또는 `<!-- page -->`.  그림은 조각 11 의 `mcq-image:` (지금은 그대로 본문에 둔다)
 *   ## 개념 확인                    ← 선택. 이 줄부터 끝까지는 문항 마크다운 문서 형식(catalog parseQuestionDoc)
 *
 * JSON: {format?, subject_id?, unit_path: string|string[], track?, title, status?, body_md, check_questions?: [문항 JSON…]}
 * 이 파일은 문서를 "읽는 것"까지만 한다. 개념 확인 문항 해석은 catalog 파서가 필요하므로 application 이 한다.
 */
import { err, ok, type Result } from "@/shared/result";
import { isContentStatus, validateLessonBody, validateLessonTitle, type ContentStatus } from "./lesson";
import { lessonPageCount, LESSON_MAX_PAGES } from "./lesson-pages";
import { orderUnits, readUnitPath, type SummaryUnitRef } from "./summary";

export const LESSON_FORMAT = "mcquiz-lesson v1";
export const SUMMARY_FORMAT = "mcquiz-summary v1";
/** 문서 한 편 상한 (UTF-8 바이트). 이슈 #110 9절 5 */
export const CONTENT_DOC_MAX_BYTES = 200 * 1024;
export const CHECK_HEADING = "개념 확인";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const byteLength = (s: string): number => new TextEncoder().encode(s).length;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** 문서 크기 검사 */
export function checkDocSize(text: string): Result<string> {
  const bytes = byteLength(text);
  if (bytes > CONTENT_DOC_MAX_BYTES) return err(`문서가 ${CONTENT_DOC_MAX_BYTES / 1024}KB 를 넘습니다 (지금 ${Math.ceil(bytes / 1024)}KB). 나눠 보내세요.`);
  return ok(text);
}

const normalizeText = (text: string): string => text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");

/** 앞머리(front matter). 앞머리가 없으면 meta 는 비고 body 는 전체 */
export function parseFrontMatter(raw: string): Result<{ meta: Record<string, string>; body: string }> {
  const text = normalizeText(raw);
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return ok({ meta: {}, body: text });
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return err("앞머리(---)가 닫히지 않았습니다.");
  const meta: Record<string, string> = {};
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const m = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!m) return err(`앞머리 ${i + 1}번째 줄을 읽지 못했습니다: "키: 값" 모양이어야 합니다.`);
    let v = m[2].trim();
    if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1);
    meta[m[1].toLowerCase()] = v;
  }
  return ok({ meta, body: lines.slice(end + 1).join("\n") });
}

/** 문서 머리의 공통 필드: format(있으면 일치), subject_id, track, status */
export function readCommonMeta(
  meta: { format?: unknown; subject_id?: unknown; track?: unknown; status?: unknown },
  expectedFormat: string,
): Result<{ subjectId: string | null; track: string | null; status: ContentStatus }> {
  const fmt = meta.format;
  if (fmt !== undefined && fmt !== null && fmt !== "") {
    if (typeof fmt !== "string" || fmt.trim().replace(/\s+/g, " ").toLowerCase() !== expectedFormat) {
      return err(`지원하지 않는 형식입니다: ${JSON.stringify(fmt)} (이 문서는 "${expectedFormat}" 이어야 합니다).`);
    }
  }
  let subjectId: string | null = null;
  if (meta.subject_id !== undefined && meta.subject_id !== null && meta.subject_id !== "") {
    if (!isUuid(typeof meta.subject_id === "string" ? meta.subject_id.trim() : meta.subject_id)) return err("subject_id 는 과목 id(uuid)여야 합니다.");
    subjectId = (meta.subject_id as string).trim().toLowerCase();
  }
  let track: string | null = null;
  if (meta.track !== undefined && meta.track !== null && meta.track !== "") {
    if (typeof meta.track !== "string") return err("track 은 트랙 이름(문자열)이어야 합니다.");
    track = meta.track.trim() || null;
  }
  let status: ContentStatus = "published";
  if (meta.status !== undefined && meta.status !== null && meta.status !== "") {
    const s = typeof meta.status === "string" ? meta.status.trim().toLowerCase() : meta.status;
    if (!isContentStatus(s)) return err(`status 는 draft 또는 published 여야 합니다 (${JSON.stringify(meta.status)}).`);
    status = s;
  }
  return ok({ subjectId, track, status });
}

/** 파싱된 레슨 문서. 개념 확인은 MD 면 checkText, JSON 이면 checkJson (둘 다 없으면 확인 문항 없음) */
export type LessonDoc = {
  subjectId: string | null;
  unitPath: string[];
  track: string | null;
  title: string;
  status: ContentStatus;
  bodyMd: string;
  pageCount: number;
  checkText: string | null;
  checkJson: unknown[] | null;
};

function finishLesson(
  common: { subjectId: string | null; track: string | null; status: ContentStatus },
  unitPath: string[],
  titleRaw: unknown,
  bodyRaw: string,
  checks: { checkText: string | null; checkJson: unknown[] | null },
): Result<LessonDoc> {
  if (!unitPath.length) return err("unit_path 가 없습니다. 레슨이 들어갈 단원 경로(예: 3장 > 2절)를 적으세요.");
  if (typeof titleRaw !== "string") return err("title 이 없습니다.");
  const title = validateLessonTitle(titleRaw);
  if (!title.ok) return title;
  const bodyMd = bodyRaw.replace(/^\n+/, "").replace(/\s+$/, "");
  if (!bodyMd.trim()) return err("레슨 본문이 비어 있습니다.");
  const body = validateLessonBody(bodyMd);
  if (!body.ok) return body;
  const pageCount = lessonPageCount(bodyMd);
  if (pageCount > LESSON_MAX_PAGES) return err(`쪽이 ${LESSON_MAX_PAGES}개를 넘습니다 (지금 ${pageCount}개). 레슨을 나누세요.`);
  return ok({ ...common, unitPath, track: common.track, title: title.data, bodyMd, pageCount, ...checks });
}

/** `## 개념 확인` 줄(코드 울타리 밖)에서 본문과 확인 절을 가른다 */
export function splitCheckSection(body: string): { bodyMd: string; checkText: string | null } {
  const lines = body.split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence && lines[i].trim().replace(/[`~]/g, "") === "") fence = null;
      continue;
    }
    if (fence === null && new RegExp(`^##[ \\t]+${CHECK_HEADING}[ \\t]*$`).test(lines[i])) {
      return { bodyMd: lines.slice(0, i).join("\n"), checkText: lines.slice(i + 1).join("\n") };
    }
  }
  return { bodyMd: body, checkText: null };
}

/** 레슨 MD 문서 읽기 */
export function parseLessonMd(raw: string): Result<LessonDoc> {
  const fm = parseFrontMatter(raw);
  if (!fm.ok) return fm;
  const common = readCommonMeta(fm.data.meta, LESSON_FORMAT);
  if (!common.ok) return common;
  const { bodyMd, checkText } = splitCheckSection(fm.data.body);
  return finishLesson(common.data, readUnitPath(fm.data.meta.unit_path), fm.data.meta.title, bodyMd, { checkText, checkJson: null });
}

/** 레슨 JSON 문서 읽기 (이미 파싱된 값) */
export function parseLessonJson(raw: unknown): Result<LessonDoc> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return err("레슨 JSON 은 객체여야 합니다.");
  const o = raw as Record<string, unknown>;
  const common = readCommonMeta(o, LESSON_FORMAT);
  if (!common.ok) return common;
  if (typeof o.body_md !== "string") return err("body_md 가 없습니다 (레슨 본문 마크다운 문자열).");
  let checkJson: unknown[] | null = null;
  if (o.check_questions !== undefined && o.check_questions !== null) {
    if (!Array.isArray(o.check_questions)) return err("check_questions 는 문항 배열이어야 합니다.");
    checkJson = o.check_questions;
  }
  return finishLesson(common.data, readUnitPath(o.unit_path), o.title, o.body_md, { checkText: null, checkJson });
}

// ---- 단원 경로 해석 ----

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => norm(x) === norm(b[i]));
const sameMixed = (u: { path: string[]; titles: string[] }, p: string[]) =>
  u.path.length === p.length && p.every((x, i) => norm(x) === norm(u.path[i]) || norm(x) === norm(u.titles[i] ?? ""));

/** 단원 경로(라벨 또는 제목, 상위 → 하위)를 단원 id 로. 없거나 모호하면 실패 — 단원을 새로 만들지 않는다 */
export function resolveUnitPath(units: SummaryUnitRef[], path: string[]): Result<{ id: string; path: string[] }> {
  const shown = path.join(" > ");
  if (!path.length) return err("단원 경로가 비어 있습니다.");
  const ordered = orderUnits(units);
  const byLabel = ordered.filter((u) => same(u.path, path));
  const byTitle = byLabel.length ? byLabel : ordered.filter((u) => same(u.titles, path));
  // 칸마다 라벨 또는 제목 (단원 라벨 규칙이 바뀌어도 옛 문서의 경로를 읽는다: "2019 개정 지침 > 1강 - 기초")
  const hits = byTitle.length ? byTitle : ordered.filter((u) => sameMixed(u, path));
  if (hits.length === 0) return err(`단원 경로를 찾을 수 없습니다: ${shown} (단원을 먼저 만드세요. 반입은 단원을 새로 만들지 않습니다).`);
  if (hits.length > 1) return err(`단원 경로가 여러 단원과 맞습니다: ${shown} (더 구체적으로 적으세요).`);
  return ok({ id: hits[0].id, path: hits[0].path });
}

/** 단원 경로를 문서에 적는 문자열 */
export const unitPathText = (path: string[]): string => path.join(" > ");

// ---- 내보내기 ----

export type LessonExportInput = {
  subjectId: string;
  unitPath: string[];
  track: string | null;
  title: string;
  status: ContentStatus;
  bodyMd: string;
};

const yamlValue = (v: string) => (/^[\s"']|[\s"']$|[:#]\s*$/.test(v) || v.includes("\n") ? JSON.stringify(v) : v);

/** 끝까지 닫히지 않은 코드 울타리가 있으면 그것을 닫는 줄을, 없으면 null */
export function openFence(body: string): string | null {
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (!f) continue;
    if (fence === null) fence = f[1];
    else if (f[1][0] === fence[0] && f[1].length >= fence.length && line.trim().replace(/[`~]/g, "") === "") fence = null;
  }
  return fence;
}

/** 레슨 MD 문서. checkMd 는 문항 마크다운 문서(catalog toQuestionDoc) 본문, 없으면 null */
export function toLessonMd(l: LessonExportInput, checkMd: string | null): string {
  const head = [
    "---",
    `format: ${LESSON_FORMAT}`,
    `subject_id: ${l.subjectId}`,
    `unit_path: ${yamlValue(unitPathText(l.unitPath))}`,
    ...(l.track ? [`track: ${yamlValue(l.track)}`] : []),
    `title: ${yamlValue(l.title)}`,
    `status: ${l.status}`,
    "---",
  ];
  const parts = [head.join("\n"), "", l.bodyMd.trim()];
  // 본문의 코드 울타리가 닫히지 않았으면 다음 절이 코드 안으로 들어가 개념 확인을 잃는다 → 울타리를 닫아 준다
  const open = openFence(l.bodyMd);
  if (open && checkMd && checkMd.trim()) parts.push(open);
  if (checkMd && checkMd.trim()) parts.push("", `## ${CHECK_HEADING}`, "", checkMd.trim());
  return parts.join("\n") + "\n";
}

/** 레슨 JSON 문서. checks 는 반입 JSON 문항 모양 */
export function toLessonJson(l: LessonExportInput, checks: unknown[]): Record<string, unknown> {
  return {
    format: LESSON_FORMAT,
    subject_id: l.subjectId,
    unit_path: l.unitPath,
    track: l.track,
    title: l.title,
    status: l.status,
    body_md: l.bodyMd,
    check_questions: checks,
  };
}
