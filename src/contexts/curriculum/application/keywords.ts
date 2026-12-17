import { err, ok } from "@/shared/result";
import { parseFrontMatter } from "../domain/content-doc";
import { CONTENT_DOC_MAX_BYTES, isUuid, resolveUnitPath, unitPathText } from "../domain/content-doc";
import type { ContentStatus } from "../domain/lesson";
import { jsonbTextBytes } from "../domain/jsonb-size";
import { readSummaryBody, readUnitPath, type SummaryKeyword } from "../domain/summary";
import { keywordJson, parseSummaryDoc, parseSummaryJson, type SummaryDoc } from "../domain/summary-doc";
import { attempt, FORBIDDEN, forbidden, LOGIN, pickSubject, readInput, resolveTrack, type ImportMode } from "./content";
import type { ContentDeps, ContentResult } from "./ports";

/**
 * kind=keywords: 단원 단위로 키워드를 고친다. 단원마다 자기 요약 행(unit_id = 그 단원, body = {keywords, wrap_up})에 저장하므로
 * 한 과목의 요약이 커도 행마다 200KB 제한 안에 든다. 보낸 단원의 행만 교체하고(보내지 않은 wrap_up·알 수 없는 키·기존 status 는 보존),
 * 없으면 새로 만든다(status 는 문서의 status, 기본 published). 과목 행(unit_id null)의 결론·마무리·다른 단원은 건드리지 않는다.
 * 문서 한 편 = 단원 하나 이상 (요약 JSON 의 units 항목 모양 {unit_path, keywords, wrap_up} 하나, 또는 {units:[…]}, 또는 '## 단원 경로' 로 시작하는 요약 MD).
 * 여러 단원은 한 번의 upsert 로 모두 저장되거나 모두 안 된다. 읽은 updated_at 은 저장 직전에 다시 확인한다 (그 뒤 수 ms 의 틈은 남는다).
 */
export type KeywordsImportInput = { mode: ImportMode; subjectId: string | null | undefined; documents: { text?: string; content?: unknown }[] };
export type KeywordsImportReport = {
  kind: "keywords";
  mode: ImportMode;
  subjectId: string;
  track: string | null;
  /** 교체하는 단원이 하나라도 있으면 update, 모두 새 행이면 create */
  action: "create" | "update";
  units: { unitId: string; unitPath: string[]; action: "create" | "replace"; before: number; after: number }[];
  warnings: string[];
};

const SKIPPED = "건너뜁니다";
type Entry = Record<string, unknown>;
const asEntry = (v: unknown): Entry | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Entry) : null);

type ReadDoc = { doc: SummaryDoc; /** 단원마다 wrap_up 을 보냈는가 (JSON 은 키 유무, MD 는 '### 마무리' 가 있는가) */ wrapSent: boolean[]; statusGiven: boolean };

function readDoc(d: { text?: string; content?: unknown }, input: KeywordsImportInput): ContentResult<ReadDoc> {
  const raw = readInput({ kind: "summary", mode: input.mode, text: d.text, content: d.content });
  if (!raw.ok) return raw;
  if ("md" in raw.data) {
    const doc = parseSummaryDoc(raw.data.md);
    if (!doc.ok) return doc;
    const fm = parseFrontMatter(raw.data.md);
    return ok({ doc: doc.data, wrapSent: doc.data.units.map((u) => u.wrapGiven === true || u.wrapUp !== null), statusGiven: fm.ok && fm.data.meta.status !== undefined });
  }
  const o = asEntry(raw.data.json);
  // 단원 항목 하나({unit_path, keywords, wrap_up})를 그대로 보내도 된다
  const single = !!o && o.unit_path !== undefined && o.units === undefined;
  const rawUnits: unknown[] = o ? (single ? [o] : Array.isArray(o.units) ? o.units : []) : [];
  // readUnitPath 는 모르는 값을 조용히 버리므로, 배열 원소는 먼저 거른다 (다른 단원에 붙지 않게)
  if (rawUnits.some((u) => { const p = asEntry(u)?.unit_path; return Array.isArray(p) && (p.length === 0 || p.some((s) => typeof s !== "string" || !s.trim())); }))
    return err("unit_path 배열은 비어 있지 않은 문자열만 담아야 합니다.");
  const doc = parseSummaryJson(single ? { ...o, units: [{ unit_path: o.unit_path, keywords: o.keywords, wrap_up: o.wrap_up }], unit_path: undefined, keywords: undefined, wrap_up: undefined } : raw.data.json);
  if (!doc.ok) return doc;
  const sent = rawUnits.map((u) => asEntry(u) !== null && "wrap_up" in (u as Entry));
  return ok({ doc: doc.data, wrapSent: sent.length === doc.data.units.length ? sent : doc.data.units.map((u) => u.wrapUp !== null), statusGiven: !!o && o.status !== undefined && o.status !== null });
}

export async function importKeywords(deps: ContentDeps, input: KeywordsImportInput): Promise<ContentResult<KeywordsImportReport>> {
  if (!deps.user) return err(LOGIN);
  if (input.mode !== "check" && input.mode !== "commit") return err("mode 는 check 또는 commit 이어야 합니다.");
  const reads = input.documents.map((d) => readDoc(d, input));
  // 인자가 없으면 문서에 적힌 과목을 쓴다 (여러 문서가 다른 과목을 적었으면 아래 문서별 검사에서 거부)
  const sid = pickSubject(input.subjectId ? null : (reads.flatMap((x) => (x.ok && x.data.doc.subjectId ? [x.data.doc.subjectId] : []))[0] ?? null), input.subjectId);
  if (!sid.ok) return sid;
  if (!isUuid(sid.data)) return err("subject_id 는 과목 id(uuid)여야 합니다.");
  const subjectId = sid.data;
  return attempt<KeywordsImportReport>(async () => {
    if (!(await deps.content.canEdit(subjectId))) return forbidden(FORBIDDEN);
    const [units, tracks, rows] = await Promise.all([deps.units.list(subjectId), deps.tracks.list(subjectId), deps.summaries.list(subjectId)]);
    const problems: string[] = [];
    const warnings: string[] = [];
    type Incoming = { unitId: string; path: string[]; keywords: SummaryKeyword[]; wrapUp: string | null; wrapSent: boolean; status: ContentStatus; statusGiven: boolean; at: string };
    const incoming: Incoming[] = [];
    let trackName: string | null | undefined;
    reads.forEach((read, i) => {
      const at = `문서 ${i + 1}`;
      if (!read.ok) {
        problems.push(`${at}: ${read.error}`);
        return;
      }
      const doc = { data: read.data.doc };
      if (doc.data.subjectId && doc.data.subjectId !== subjectId) problems.push(`${at}: 문서의 subject_id 가 요청이나 다른 문서의 subject_id 와 다릅니다.`);
      if (doc.data.conclusion || doc.data.wrapUp) problems.push(`${at}: 과목 전체 결론·마무리는 kind=keywords 로 고치지 않습니다 (단원 항목만 보내세요).`);
      if (trackName !== undefined && trackName !== doc.data.track) problems.push(`${at}: 문서마다 트랙이 다릅니다.`);
      trackName = doc.data.track;
      for (const w of doc.data.warnings) {
        if (w.includes(SKIPPED)) problems.push(`${at}: ${w.replace(SKIPPED, "저장하지 않습니다")} 키워드가 빈 단원은 거부합니다 (실수로 지우는 것을 막습니다).`);
        else warnings.push(`${at}: ${w}`);
      }
      for (const [ui, u] of doc.data.units.entries()) {
        const r = resolveUnitPath(units, u.unitPath);
        if (!r.ok) problems.push(`${at}: ${r.error}`);
        else if (!u.keywords.length) problems.push(`${at}: 단원 "${unitPathText(r.data.path)}" 의 키워드가 비어 있습니다 (실수로 지우는 것을 막습니다).`);
        else incoming.push({ unitId: r.data.id, path: r.data.path, keywords: u.keywords, wrapUp: u.wrapUp, wrapSent: read.data.wrapSent[ui] === true, status: doc.data.status, statusGiven: read.data.statusGiven, at });
      }
    });
    const dup = incoming.find((u, i) => incoming.findIndex((x) => x.unitId === u.unitId) !== i);
    if (dup) problems.push(`같은 단원이 두 번 나옵니다: ${unitPathText(dup.path)}`);
    if (problems.length) return err(problems.join("\n"));
    const track = resolveTrack(tracks, trackName ?? null);
    if (!track.ok) return track;

    // 과목 행(unit_id 없음)의 body.units 에 같은 단원이 이미 있으면 화면에 두 번 보인다 → 저장하지 않고 거부
    const subjectRow = rows.find((r) => r.unitId === null && r.trackId === track.data) ?? null;
    const inSubjectRow = new Set(
      readSummaryBody(subjectRow?.body).parts.flatMap((p) => {
        const hit = p.path.length ? resolveUnitPath(units, p.path) : null;
        return hit?.ok ? [hit.data.id] : [];
      }),
    );
    const clash = incoming.filter((u) => inSubjectRow.has(u.unitId));
    if (clash.length) return err(clash.map((u) => `단원 "${unitPathText(u.path)}" 은(는) 과목 요약(kind=summary 로 넣은 전체 요약) 안에 이미 있어 단원별로 따로 저장하면 화면에 두 번 보입니다. 과목 요약에서 그 단원을 빼고 다시 넣은 뒤 보내세요. 아무것도 저장하지 않았습니다.`).join("\n"));

    const out: { unitId: string; expectedUpdatedAt: string | null; status: ContentStatus; body: Record<string, unknown> }[] = [];
    const reportUnits: KeywordsImportReport["units"] = [];
    for (const u of incoming) {
      const old = rows.find((r) => r.unitId === u.unitId && r.trackId === track.data) ?? null;
      const oldBody = old ? readSummaryBody(old.body) : null;
      if (old && oldBody && oldBody.parts.length) return err(`단원 "${unitPathText(u.path)}" 의 요약 행에 units 항목이 들어 있어 kind=keywords 로 바꿀 수 없습니다. 아무것도 저장하지 않았습니다.`);
      // 바뀌는 것은 keywords 와 보낸 wrap_up 뿐: 알 수 없는 키·보내지 않은 wrap_up·기존 status 는 그대로
      const body = old ? { ...old.body, keywords: u.keywords.map(keywordJson), ...(u.wrapSent ? { wrap_up: u.wrapUp } : {}) } : { keywords: u.keywords.map(keywordJson), wrap_up: u.wrapUp };
      if (old && u.statusGiven) warnings.push(`${u.at}: 단원 "${unitPathText(u.path)}" 는 이미 있어 status 를 바꾸지 않았습니다.`);
      const bytes = jsonbTextBytes(body);
      if (bytes > CONTENT_DOC_MAX_BYTES) return err(`단원 "${unitPathText(u.path)}" 의 요약이 200KB 를 넘습니다(지금 ${Math.ceil(bytes / 1024)}KB). 키워드를 줄이세요. 아무것도 저장하지 않았습니다.`);
      out.push({ unitId: u.unitId, expectedUpdatedAt: old?.updatedAt ?? null, status: old ? old.status : u.status, body });
      reportUnits.push({ unitId: u.unitId, unitPath: u.path, action: old ? "replace" : "create", before: oldBody?.keywords.length ?? 0, after: u.keywords.length });
    }
    const report: KeywordsImportReport = { kind: "keywords", mode: input.mode, subjectId, track: trackName ?? null, action: reportUnits.some((x) => x.action === "replace") ? "update" : "create", units: reportUnits, warnings };
    if (input.mode === "check") return ok(report);
    const saved = await deps.content.saveUnitSummaries({ subjectId, trackId: track.data, rows: out });
    return saved.ok ? ok(report) : saved;
  });
}
