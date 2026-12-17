/**
 * 키워드 요약 문서 (mcquiz-summary v1, 순수). 이슈 #110 7절. 문서 한 편 = 한 과목(트랙)의 요약 전체.
 *
 * MD:
 *   ---
 *   format: mcquiz-summary v1   (선택)
 *   subject_id: <uuid>          (선택, 도구·API 인자로도 가능)
 *   track: 초급                  (선택)
 *   status: published           (선택, 기본 published)
 *   ---
 *   # 결론
 *   과목 전체 결론 (여러 줄)
 *   ## 3장 > 2절                 ← 단원 경로. 없는 단원이면 반입 실패
 *   - ★ 키워드 — 짧은 설명        ← ★ 가 있으면 중요 표시. 구분은 ` — `(또는 ` – `, ` - `)
 *     > 원문: 키워드 바로 아래의 원문 인용 (여러 줄은 `>` 로 이어 쓴다)
 *   ### 마무리
 *   이 단원의 한두 줄 마무리
 *   # 마무리                      ← 과목 전체 마무리 (선택)
 *
 * JSON: {format?, subject_id?, track?, status?, conclusion?, wrap_up?, units: [{unit_path, keywords: [{term, desc, star, source}], wrap_up}]}
 *
 * 저장 모양은 요약 화면(readSummaryBody)이 읽는 모양과 같다: {conclusion, wrap_up, units: [{unit_path: string[], keywords, wrap_up}]}.
 * 한 문서가 한 행(unit_id null)으로 저장되고, 화면이 unit_path 로 단원 칸에 붙인다.
 */
import { err, ok, type Result } from "@/shared/result";
import { checkDocSize, parseFrontMatter, readCommonMeta, SUMMARY_FORMAT, unitPathText } from "./content-doc";
import type { ContentStatus } from "./lesson";
import { readUnitPath, type SummaryKeyword, type SummarySection } from "./summary";

/** wrapGiven: MD 에 '### 마무리' 절이 있었는가 (비어 있어도 true — kind=keywords 가 "마무리를 지우라"는 뜻으로 읽는다) */
export type SummaryDocUnit = { unitPath: string[]; keywords: SummaryKeyword[]; wrapUp: string | null; wrapGiven?: true };
export type SummaryDoc = {
  subjectId: string | null;
  track: string | null;
  status: ContentStatus;
  conclusion: string | null;
  wrapUp: string | null;
  units: SummaryDocUnit[];
  warnings: string[];
};

const TERM_MAX = 200;
const TEXT_MAX = 5000;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const SEP = /\s+[—–]\s+|\s+-\s+/;

const blockText = (lines: string[]): string | null => lines.join("\n").trim() || null;

/** `- ★ 키워드 — 설명` 한 줄. ★★ 는 level 2. 키워드에 줄표가 있으면 `**굵게 — 줄표**` 로 감싼다 */
function parseKeywordLine(rest: string): SummaryKeyword | null {
  let s = rest.trim();
  let star = false;
  let level: 1 | 2 | undefined;
  if (s.startsWith("★")) {
    star = true;
    if (s.startsWith("★★")) {
      level = 2;
      s = s.slice(2).trim();
    } else s = s.slice(1).trim();
  }
  if (!s) return null;
  const mk = (term: string, desc: string): SummaryKeyword | null => (term ? { term, desc, star, source: null, ...(level ? { level } : {}) } : null);
  const bold = /^\*\*(.+?)\*\*(?:\s+[—–]\s+|\s+-\s+|$)(.*)$/.exec(s);
  if (bold && bold[1].trim()) return mk(bold[1].trim(), bold[2].trim());
  const m = SEP.exec(s);
  return mk((m ? s.slice(0, m.index) : s).trim(), m ? s.slice(m.index + m[0].length).trim() : "");
}

/**
 * 결론·마무리 같은 자유 글 안의 `#`~`###` 제목처럼 보이는 줄은 문서 구조와 구분하려고 내보낼 때 앞에 `\` 를 하나 붙이고,
 * 읽을 때 한 겹 벗긴다 (코드 울타리 안은 그대로). 이미 `\## ` 로 시작하는 글도 `\\## ` 로 감싸 되돌릴 수 있다
 */
const HEADING_LIKE = /^\\*#{1,3}[ \t]/;
const unescapeHeading = (line: string): string => (HEADING_LIKE.test(line) ? line.slice(1) : line);
function escapeFreeText(text: string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const f = FENCE.exec(line);
      if (f) {
        if (fence === null) fence = f[1][0];
        else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
        return line;
      }
      return fence === null && HEADING_LIKE.test(line) ? `\\${line}` : line;
    })
    .join("\n");
}

/** 요약 MD 문서 읽기 */
export function parseSummaryMd(raw: string): Result<SummaryDoc> {
  const fm = parseFrontMatter(raw);
  if (!fm.ok) return fm;
  const common = readCommonMeta(fm.data.meta, SUMMARY_FORMAT);
  if (!common.ok) return common;

  const warnings: string[] = [];
  const errors: string[] = [];
  type Mode = "none" | "conclusion" | "wrapAll" | "unit" | "unitWrap";
  let mode: Mode = "none";
  const conclusion: string[] = [];
  const wrapAll: string[] = [];
  const units: (SummaryDocUnit & { wrapLines: string[] })[] = [];
  let cur: (typeof units)[number] | null = null;
  let lastKeyword: SummaryKeyword | null = null;
  let inSource = false;
  let fence: string | null = null;

  const lines = fm.data.body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const at = `${i + 1}번째 줄`;
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence && line.trim().replace(/[`~]/g, "") === "") fence = null;
    }
    const inFence = fence !== null || f !== null;
    if (!inFence) {
      const h = /^(#{1,3})[ \t]+(.*?)[ \t]*$/.exec(line);
      if (h) {
        const level = h[1].length;
        const title = h[2];
        lastKeyword = null;
        inSource = false;
        if (level === 1 && title === "결론") { mode = "conclusion"; continue; }
        if (level === 1 && title === "마무리") { mode = "wrapAll"; continue; }
        if (level === 2) {
          const path = readUnitPath(title);
          if (!path.length) { errors.push(`${at}: 단원 경로가 비어 있습니다.`); mode = "none"; cur = null; continue; }
          cur = { unitPath: path, keywords: [], wrapUp: null, wrapLines: [] };
          units.push(cur);
          mode = "unit";
          continue;
        }
        if (level === 3 && title === "마무리" && cur) { mode = "unitWrap"; cur.wrapGiven = true; continue; }
        warnings.push(`${at}: 알 수 없는 제목 "${line.trim()}" 은(는) 무시했습니다.`);
        mode = "none"; // 알 수 없는 제목 아래 줄은 어느 절에도 속하지 않는다
        continue;
      }
    }
    const free = inFence ? line : unescapeHeading(line);
    if (mode === "conclusion") { conclusion.push(free); continue; }
    if (mode === "wrapAll") { wrapAll.push(free); continue; }
    if (mode === "unitWrap") { cur?.wrapLines.push(free); continue; }
    if (!line.trim()) { inSource = false; continue; }
    if (mode !== "unit" || !cur) {
      warnings.push(`${at}: 어느 절에도 속하지 않는 줄은 무시했습니다.`);
      continue;
    }
    const src = /^\s*>[ \t]*원문[ \t]*[:：][ \t]?(.*)$/.exec(line);
    if (src) {
      if (!lastKeyword) { errors.push(`${at}: "> 원문:" 앞에 키워드 줄이 없습니다.`); continue; }
      lastKeyword.source = src[1].trim() || null;
      inSource = true;
      continue;
    }
    const quote = /^\s*>[ \t]?(.*)$/.exec(line);
    if (quote && inSource && lastKeyword) {
      lastKeyword.source = [lastKeyword.source, quote[1].trim()].filter(Boolean).join("\n") || null;
      continue;
    }
    const bullet = /^\s*[-*+][ \t]+(.*)$/.exec(line);
    if (bullet) {
      const kw = parseKeywordLine(bullet[1]);
      if (!kw) { errors.push(`${at}: 키워드 줄을 읽지 못했습니다 ("- ★ 키워드 — 설명" 모양).`); continue; }
      cur.keywords.push(kw);
      lastKeyword = kw;
      inSource = false;
      continue;
    }
    if (/^\s{2,}\S/.test(line) && lastKeyword && !inSource) {
      lastKeyword.desc = [lastKeyword.desc, line.trim()].filter(Boolean).join(" ");
      continue;
    }
    warnings.push(`${at}: 키워드 줄이 아니어서 무시했습니다: ${line.trim().slice(0, 40)}`);
  }
  if (errors.length) return err(errors.join("\n"));
  return buildDoc(common.data, blockText(conclusion), blockText(wrapAll), units.map((u) => ({ unitPath: u.unitPath, keywords: u.keywords, wrapUp: blockText(u.wrapLines), ...(u.wrapGiven ? { wrapGiven: true as const } : {}) })), warnings);
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** 요약 JSON 문서 읽기 (이미 파싱된 값). 모양이 틀리면 조용히 버리지 않고 실패한다 */
export function parseSummaryJson(raw: unknown): Result<SummaryDoc> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return err("요약 JSON 은 객체여야 합니다.");
  const o = raw as Record<string, unknown>;
  const common = readCommonMeta(o, SUMMARY_FORMAT);
  if (!common.ok) return common;
  const errors: string[] = [];
  for (const k of ["conclusion", "wrap_up"] as const) {
    if (o[k] !== undefined && o[k] !== null && typeof o[k] !== "string") errors.push(`${k} 는 문자열이어야 합니다.`);
  }
  const rawUnits = o.units === undefined || o.units === null ? [] : o.units;
  if (!Array.isArray(rawUnits)) return err("units 는 배열이어야 합니다.");
  const units: SummaryDocUnit[] = rawUnits.map((u, ui) => {
    const at = `units[${ui}]`;
    if (!u || typeof u !== "object" || Array.isArray(u)) { errors.push(`${at}: 객체여야 합니다.`); return { unitPath: [], keywords: [], wrapUp: null }; }
    const uo = u as Record<string, unknown>;
    const path = readUnitPath(uo.unit_path);
    if (!path.length) errors.push(`${at}: unit_path 가 없습니다.`);
    if (uo.wrap_up !== undefined && uo.wrap_up !== null && typeof uo.wrap_up !== "string") errors.push(`${at}: wrap_up 은 문자열이어야 합니다.`);
    const rawKw = uo.keywords === undefined || uo.keywords === null ? [] : uo.keywords;
    if (!Array.isArray(rawKw)) { errors.push(`${at}: keywords 는 배열이어야 합니다.`); return { unitPath: path, keywords: [], wrapUp: str(uo.wrap_up) }; }
    const keywords = rawKw.map((k, ki): SummaryKeyword => {
      const ko = k && typeof k === "object" && !Array.isArray(k) ? (k as Record<string, unknown>) : null;
      const term = ko ? str(ko.term) : null;
      if (!ko || !term) errors.push(`${at}.keywords[${ki}]: term 이 없습니다.`);
      if (ko && ko.star !== undefined && ko.star !== null && typeof ko.star !== "boolean") errors.push(`${at}.keywords[${ki}]: star 는 true/false 여야 합니다.`);
      if (ko && ko.level !== undefined && ko.level !== null && ko.level !== 1 && ko.level !== 2) errors.push(`${at}.keywords[${ki}]: level 은 1 또는 2 여야 합니다.`);
      for (const f of ["desc", "source"] as const) {
        if (ko && ko[f] !== undefined && ko[f] !== null && typeof ko[f] !== "string") errors.push(`${at}.keywords[${ki}]: ${f} 는 문자열이어야 합니다.`);
      }
      const level2 = ko?.level === 2;
      return { term: term ?? "", desc: ko ? (str(ko.desc) ?? "") : "", star: ko?.star === true || level2, source: ko ? str(ko.source) : null, ...(level2 ? { level: 2 as const } : {}) };
    });
    return { unitPath: path, keywords, wrapUp: str(uo.wrap_up) };
  });
  if (errors.length) return err(errors.join("\n"));
  return buildDoc(common.data, str(o.conclusion), str(o.wrap_up), units, []);
}

function buildDoc(
  common: { subjectId: string | null; track: string | null; status: ContentStatus },
  conclusion: string | null,
  wrapUp: string | null,
  units: SummaryDocUnit[],
  warnings: string[],
): Result<SummaryDoc> {
  const errors: string[] = [];
  const seen = new Set<string>();
  const kept: SummaryDocUnit[] = [];
  for (const u of units) {
    const key = unitPathText(u.unitPath).replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) errors.push(`단원 "${unitPathText(u.unitPath)}" 이(가) 두 번 나옵니다.`);
    seen.add(key);
    for (const k of u.keywords) {
      if ([...k.term].length > TERM_MAX) errors.push(`키워드가 ${TERM_MAX}자를 넘습니다: ${k.term.slice(0, 20)}…`);
      for (const t of [k.desc, k.source ?? ""]) if ([...t].length > TEXT_MAX) errors.push(`"${k.term}" 의 설명·원문이 ${TEXT_MAX}자를 넘습니다.`);
    }
    if (!u.keywords.length && !u.wrapUp) {
      warnings.push(`단원 "${unitPathText(u.unitPath)}" 에 키워드·마무리가 없어 건너뜁니다.`);
      continue;
    }
    kept.push(u);
  }
  for (const t of [conclusion, wrapUp]) if (t && [...t].length > TEXT_MAX * 2) errors.push("결론·마무리가 너무 깁니다.");
  if (!conclusion && !wrapUp && !kept.length) errors.push("요약에 내용이 없습니다 (결론이나 단원 키워드를 넣으세요).");
  if (errors.length) return err(errors.join("\n"));
  return ok({ ...common, conclusion, wrapUp, units: kept, warnings });
}

/** 문서 한 편의 크기 검사 + 형식 자동 판별(`{` 로 시작하면 JSON) 후 읽기 */
export function parseSummaryDoc(text: string): Result<SummaryDoc> {
  const size = checkDocSize(text);
  if (!size.ok) return size;
  if (text.trimStart().startsWith("{")) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return err(`JSON 을 읽지 못했습니다: ${(e as Error).message}`);
    }
    return parseSummaryJson(raw);
  }
  return parseSummaryMd(text);
}

/** 저장 모양 (요약 화면 readSummaryBody 가 읽는 모양). unit_path 는 단원의 정식 경로 라벨(상위 → 하위)로 바꿔 넣는다 */
/** 저장·내보내기용 키워드 객체 (level 은 2 일 때만 적는다 — 기존 데이터·내보내기 모양은 그대로) */
export const keywordJson = (k: SummaryKeyword) => ({ term: k.term, desc: k.desc, star: k.star, source: k.source, ...(k.level === 2 ? { level: 2 } : {}) });

export function summaryBodyOf(doc: Pick<SummaryDoc, "conclusion" | "wrapUp" | "units">, paths: string[][]): Record<string, unknown> {
  return {
    conclusion: doc.conclusion,
    wrap_up: doc.wrapUp,
    units: doc.units.map((u, i) => ({
      unit_path: paths[i] ?? u.unitPath,
      keywords: u.keywords.map(keywordJson),
      wrap_up: u.wrapUp,
    })),
  };
}

// ---- 내보내기 ----

export type SummaryExportInput = { subjectId: string; track: string | null; status: ContentStatus; conclusion: string | null; wrapUp: string | null; sections: Pick<SummarySection, "path" | "keywords" | "wrapUp">[] };

const yamlValue = (v: string) => (/^[\s"']|[\s"']$/.test(v) ? JSON.stringify(v) : v);

export function toSummaryMd(s: SummaryExportInput): string {
  const out: string[] = ["---", `format: ${SUMMARY_FORMAT}`, `subject_id: ${s.subjectId}`, ...(s.track ? [`track: ${yamlValue(s.track)}`] : []), `status: ${s.status}`, "---", ""];
  if (s.conclusion) out.push("# 결론", "", escapeFreeText(s.conclusion), "");
  for (const sec of s.sections) {
    out.push(`## ${unitPathText(sec.path)}`, "");
    for (const k of sec.keywords) {
      out.push(`- ${k.level === 2 ? "★★ " : k.star ? "★ " : ""}${SEP.test(k.term) && !k.term.includes("**") ? `**${k.term}**` : k.term}${k.desc ? ` — ${k.desc.replace(/\n+/g, " ")}` : ""}`);
      if (k.source) out.push(...k.source.split("\n").map((l, i) => (i === 0 ? `  > 원문: ${l}` : `  > ${l}`)));
    }
    if (sec.wrapUp) out.push("", "### 마무리", "", escapeFreeText(sec.wrapUp));
    out.push("");
  }
  if (s.wrapUp) out.push("# 마무리", "", escapeFreeText(s.wrapUp), "");
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function toSummaryJson(s: SummaryExportInput): Record<string, unknown> {
  return {
    format: SUMMARY_FORMAT,
    subject_id: s.subjectId,
    track: s.track,
    status: s.status,
    conclusion: s.conclusion,
    wrap_up: s.wrapUp,
    units: s.sections.map((sec) => ({
      unit_path: sec.path,
      keywords: sec.keywords.map(keywordJson),
      wrap_up: sec.wrapUp,
    })),
  };
}
