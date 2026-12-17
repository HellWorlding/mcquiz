import { err, ok } from "@/shared/result";
import { isUuid, resolveUnitPath, unitPathText } from "../domain/content-doc";
import { orderUnits, readSummaryBody, readUnitPath, type SummaryKeyword } from "../domain/summary";
import { parseSummaryDoc, parseSummaryJson, type SummaryDoc } from "../domain/summary-doc";
import { attempt, FORBIDDEN, forbidden, LOGIN, pickSubject, readInput, resolveTrack, type ImportMode } from "./content";
import type { ContentDeps, ContentResult } from "./ports";

/**
 * kind=keywords: 단원 단위로 키워드를 고친다. 보낸 단원만 교체하고 나머지 단원·결론·마무리·status 는 그대로 둔다.
 * 문서 한 편 = 단원 하나 이상 (요약 JSON 의 units 항목 모양 {unit_path, keywords, wrap_up} 하나, 또는 {units:[…]}, 또는 '## 단원 경로' 로 시작하는 요약 MD).
 * 여러 문서는 합쳐 한 번에 저장한다. 읽은 updated_at 이 저장 때 같을 때만 쓴다 (다르면 conflict).
 */
export type KeywordsImportInput = { mode: ImportMode; subjectId: string | null | undefined; documents: { text?: string; content?: unknown }[] };
export type KeywordsImportReport = {
  kind: "keywords";
  mode: ImportMode;
  subjectId: string;
  track: string | null;
  /** 요약 행이 새로 만들어지는가(create, status draft) · 기존 행의 단원만 바뀌는가(update) */
  action: "create" | "update";
  units: { unitId: string; unitPath: string[]; action: "create" | "replace"; before: number; after: number }[];
  warnings: string[];
};

const SKIPPED = "건너뜁니다";
type Entry = Record<string, unknown>;
const asEntry = (v: unknown): Entry | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Entry) : null);
const kwOut = (k: SummaryKeyword) => ({ term: k.term, desc: k.desc, star: k.star, source: k.source });

function readDoc(d: { text?: string; content?: unknown }, input: KeywordsImportInput): ContentResult<SummaryDoc> {
  const raw = readInput({ kind: "summary", mode: input.mode, text: d.text, content: d.content });
  if (!raw.ok) return raw;
  if ("md" in raw.data) return parseSummaryDoc(raw.data.md);
  const o = asEntry(raw.data.json);
  // readUnitPath 는 모르는 값을 조용히 버리므로, 배열 원소는 먼저 거른다 (다른 단원에 붙지 않게)
  const paths = o ? (o.units === undefined ? [o.unit_path] : Array.isArray(o.units) ? o.units.map((u) => asEntry(u)?.unit_path) : []) : [];
  if (paths.some((p) => Array.isArray(p) && (p.length === 0 || p.some((s) => typeof s !== "string" || !s.trim())))) return err("unit_path 배열은 비어 있지 않은 문자열만 담아야 합니다.");
  // 단원 항목 하나({unit_path, keywords, wrap_up})를 그대로 보내도 된다
  return parseSummaryJson(o && o.unit_path !== undefined && o.units === undefined ? { ...o, units: [{ unit_path: o.unit_path, keywords: o.keywords, wrap_up: o.wrap_up }], unit_path: undefined, keywords: undefined, wrap_up: undefined } : raw.data.json);
}

export async function importKeywords(deps: ContentDeps, input: KeywordsImportInput): Promise<ContentResult<KeywordsImportReport>> {
  if (!deps.user) return err(LOGIN);
  if (input.mode !== "check" && input.mode !== "commit") return err("mode 는 check 또는 commit 이어야 합니다.");
  const sid = pickSubject(null, input.subjectId);
  if (!sid.ok) return sid;
  if (!isUuid(sid.data)) return err("subject_id 는 과목 id(uuid)여야 합니다.");
  const subjectId = sid.data;
  return attempt<KeywordsImportReport>(async () => {
    if (!(await deps.content.canEdit(subjectId))) return forbidden(FORBIDDEN);
    const [units, tracks, rows] = await Promise.all([deps.units.list(subjectId), deps.tracks.list(subjectId), deps.summaries.list(subjectId)]);
    const problems: string[] = [];
    const warnings: string[] = [];
    const incoming: { unitId: string; path: string[]; keywords: SummaryKeyword[]; wrapUp: string | null }[] = [];
    let trackName: string | null | undefined;
    input.documents.forEach((d, i) => {
      const at = `문서 ${i + 1}`;
      const doc = readDoc(d, input);
      if (!doc.ok) return void problems.push(`${at}: ${doc.error}`);
      if (doc.data.subjectId && doc.data.subjectId !== subjectId) problems.push(`${at}: 문서의 subject_id 와 요청의 subject_id 가 다릅니다.`);
      if (doc.data.conclusion || doc.data.wrapUp) problems.push(`${at}: 과목 전체 결론·마무리는 kind=keywords 로 고치지 않습니다 (단원 항목만 보내세요).`);
      if (trackName !== undefined && trackName !== doc.data.track) problems.push(`${at}: 문서마다 트랙이 다릅니다.`);
      trackName = doc.data.track;
      for (const w of doc.data.warnings) {
        if (w.includes(SKIPPED)) problems.push(`${at}: ${w.replace(SKIPPED, "저장하지 않습니다")} 키워드가 빈 단원은 거부합니다 (실수로 지우는 것을 막습니다).`);
        else warnings.push(`${at}: ${w}`);
      }
      for (const u of doc.data.units) {
        const r = resolveUnitPath(units, u.unitPath);
        if (!r.ok) problems.push(`${at}: ${r.error}`);
        else if (!u.keywords.length) problems.push(`${at}: 단원 "${unitPathText(r.data.path)}" 의 키워드가 비어 있습니다 (실수로 지우는 것을 막습니다).`);
        else incoming.push({ unitId: r.data.id, path: r.data.path, keywords: u.keywords, wrapUp: u.wrapUp });
      }
    });
    const dup = incoming.find((u, i) => incoming.findIndex((x) => x.unitId === u.unitId) !== i);
    if (dup) problems.push(`같은 단원이 두 번 나옵니다: ${unitPathText(dup.path)}`);
    if (problems.length) return err(problems.join("\n"));
    const track = resolveTrack(tracks, trackName ?? null);
    if (!track.ok) return track;

    const existing = rows.find((r) => r.unitId === null && r.trackId === track.data) ?? null;
    const body = existing ? { ...existing.body } : {};
    const ordered = orderUnits(units);
    const rawUnits: unknown[] = Array.isArray(body.units) ? body.units : [];
    // 기존 항목: 단원 경로를 못 찾는 항목은 id 없이 그대로 둔다
    const kept = rawUnits.map((raw) => {
      const hit = resolveUnitPath(units, readUnitPath(asEntry(raw)?.unit_path));
      return { raw, id: hit.ok ? hit.data.id : null, keywords: readSummaryBody({ units: [raw] }).parts[0]?.keywords.length ?? 0 };
    });
    const oldById = new Map(kept.flatMap((k) => (k.id ? [[k.id, k] as const] : [])));
    const sent = new Set(incoming.map((u) => u.unitId));
    const merged = [
      ...kept.filter((k) => !(k.id && sent.has(k.id))).map((k) => ({ order: k.id ? ordered.findIndex((u) => u.id === k.id) : Number.MAX_SAFE_INTEGER, entry: k.raw as unknown })),
      ...incoming.map((u) => ({ order: ordered.findIndex((o) => o.id === u.unitId), entry: { unit_path: u.path, keywords: u.keywords.map(kwOut), wrap_up: u.wrapUp } as unknown })),
    ]
      .map((m, i) => ({ ...m, i }))
      .sort((a, b) => a.order - b.order || a.i - b.i)
      .map((m) => m.entry);
    const report: KeywordsImportReport = {
      kind: "keywords", mode: input.mode, subjectId, track: trackName ?? null, action: existing ? "update" : "create", warnings,
      units: incoming.map((u) => {
        const old = oldById.get(u.unitId);
        return { unitId: u.unitId, unitPath: u.path, action: old ? ("replace" as const) : ("create" as const), before: old?.keywords ?? 0, after: u.keywords.length };
      }),
    };
    if (input.mode === "check") return ok(report);
    const saved = await deps.content.saveSummaryBody({ subjectId, trackId: track.data, id: existing?.id ?? null, expectedUpdatedAt: existing?.updatedAt ?? null, body: { ...body, units: merged } });
    return saved.ok ? ok({ ...report, action: saved.data.action }) : saved;
  });
}
