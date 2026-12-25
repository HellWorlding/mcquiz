import type { CatalogApi } from "@/contexts/catalog";
import { chunkText, type KnowledgeApi } from "@/contexts/knowledge";
import { parseFrontMatter, readUnitPath } from "@/contexts/curriculum";
import type { CurrentUser } from "@/contexts/access";

/**
 * import_content 의 kind=unit(단원 만들기)·kind=source(원자료 등록). 종류별 처리는 tools.ts 의 표(IMPORT_KINDS)에 모이고,
 * 여기는 그 두 처리와 문서 읽기만 둔다. 규칙(단원 생성·자료 등록·K6 교체)은 catalog·knowledge 의 공개 API 가 갖는다.
 * 처리는 도구 응답이 아니라 결과 모양(KindOutcome)을 돌려준다 — tools.ts 가 JSON 으로 감싼다.
 */

export type Doc = string | Record<string, unknown>;
export type KindArgs = { documents: Doc[]; subjectId: string | undefined; mode: "check" | "commit"; embed: boolean };
export type KindCtx = { user: CurrentUser; catalog: Pick<CatalogApi, "getSubject" | "planUnitPaths" | "ensureUnitPaths">; knowledge: Pick<KnowledgeApi, "listSources" | "registerSource" | "embedPending">; /** 시계 (테스트용, 기본 Date.now) */ now?: () => number };
export type KindOutcome = { ok: true; body: unknown; partial?: boolean } | { ok: false; error: string; body?: unknown };

const SUBJECT_MISSING = "과목을 찾을 수 없거나 볼 권한이 없습니다.";
const ADMIN_ONLY = (what: string) => `${what}은(는) 관리자 계정만 할 수 있습니다. 아무것도 저장하지 않았습니다.`;
/** 도구 전체 제한(45초) 안에서 임베딩에 쓸 수 있는 시간. 등록·응답 몫을 남긴다 */
export const EMBED_TOTAL_BUDGET_MS = 30_000;
const MIN_EMBED_SLICE_MS = 1_000;
const SEGMENT_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const problemsOut = (problems: { index: number; error: string }[]): KindOutcome => ({ ok: false, error: "검사에서 틀린 문서가 있어 아무것도 저장하지 않았습니다.", body: { saved: 0, problems } });

const pathTextOf = (path: string[]) => path.join(" > ");
function readPath(raw: unknown): { path: string[] } | { error: string } {
  if (raw === undefined || raw === null || raw === "") return { path: [] };
  if (typeof raw !== "string" && !Array.isArray(raw)) return { error: "unit_path 는 '상위 > 하위' 문자열이거나 문자열 배열이어야 합니다." };
  // readUnitPath 는 모르는 값을 조용히 버리므로, 배열 원소는 여기서 먼저 거른다 (다른 단원에 붙거나 연결이 지워지지 않게)
  if (Array.isArray(raw) && (raw.length === 0 || raw.some((s) => typeof s !== "string" || !s.trim()))) return { error: "unit_path 배열은 비어 있지 않은 문자열만 담아야 합니다." };
  const path = readUnitPath(raw);
  if (path.some((s) => s.length > SEGMENT_MAX)) return { error: `단원 이름은 ${SEGMENT_MAX}자까지입니다.` };
  return { path };
}

// ---- kind=unit ----

function readUnitDoc(d: Doc, subjectId: string): { path: string[] } | { error: string } {
  if (typeof d !== "string" && d.subject_id !== undefined && d.subject_id !== subjectId) return { error: "문서의 subject_id 가 도구 인자 subject_id 와 다릅니다." };
  const r = readPath(typeof d === "string" ? d : d.unit_path);
  if ("error" in r) return r;
  return r.path.length ? r : { error: "unit_path 가 없습니다. '04 컴파일 > 01 컴파일러' 같은 경로(문자열 또는 배열)를 보내세요." };
}

export async function importUnits(ctx: KindCtx, a: KindArgs): Promise<KindOutcome> {
  if (!ctx.user.isAdmin) return { ok: false, error: ADMIN_ONLY("단원 만들기") };
  if (!a.subjectId) return { ok: false, error: "kind=unit 은 subject_id 가 필요합니다 (list_subjects)." };
  if (!(await ctx.catalog.getSubject(a.subjectId))) return { ok: false, error: SUBJECT_MISSING };
  const paths: string[][] = [];
  const problems: { index: number; error: string }[] = [];
  a.documents.forEach((d, i) => {
    const r = readUnitDoc(d, a.subjectId!);
    if ("error" in r) problems.push({ index: i + 1, error: r.error });
    else paths.push(r.path);
  });
  if (problems.length) return problemsOut(problems);
  const plan = await ctx.catalog.planUnitPaths(a.subjectId, paths);
  if (!plan.ok) return { ok: false, error: plan.error };
  const willCreate = plan.data.reduce((n, p) => n + p.missing.length, 0);
  const results = plan.data.map((p, i) => ({ index: i + 1, unit_path: pathTextOf(p.path), will_create: p.missing, exists: p.missing.length === 0 }));
  if (a.mode === "check") return { ok: true, body: { mode: "check", saved: 0, will_create: willCreate, results } };
  const r = await ctx.catalog.ensureUnitPaths(a.subjectId, paths);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, body: { mode: "commit", created: r.data.created, existing_paths: r.data.existing, results } };
}

// ---- kind=source ----

type SourceDoc = { title: string; unitPath: string[]; url: string | null; body: string };

function readSourceDoc(d: Doc, subjectId: string): { doc: SourceDoc } | { error: string } {
  let meta: Record<string, unknown>;
  let body: unknown;
  if (typeof d === "string") {
    const fm = parseFrontMatter(d);
    if (!fm.ok) return { error: fm.error };
    meta = fm.data.meta;
    body = fm.data.body;
  } else {
    meta = d;
    body = d.body_md;
  }
  if (meta.subject_id !== undefined && meta.subject_id !== null && meta.subject_id !== "" && meta.subject_id !== subjectId) return { error: "문서의 subject_id 가 도구 인자 subject_id 와 다릅니다." };
  const title = typeof meta.title === "string" ? meta.title.trim() : "";
  if (!title) return { error: "title 이 없습니다 (머리말의 title: …). 같은 과목·같은 제목은 기존 자료를 교체합니다." };
  if (title.length > 200) return { error: "title 은 200자까지입니다." };
  const url = typeof meta.url === "string" && meta.url.trim() ? meta.url.trim() : null;
  if (meta.url !== undefined && meta.url !== null && meta.url !== "" && (url === null || !/^https?:\/\/\S+$/.test(url))) return { error: "url 은 http(s) 주소 한 줄이어야 합니다." };
  if (typeof body !== "string" || !body.trim()) return { error: "본문이 비어 있습니다." };
  const p = readPath(meta.unit_path);
  if ("error" in p) return p;
  return { doc: { title, unitPath: p.path, url, body } };
}

/** 등록 입력 본문. 출처 url 은 머리말로 앞에 붙여 registerSource 가 떼어 가게 한다 (본문 첫 줄들을 url 로 오인하지 않도록 항상 감싼다) */
const registerText = (d: SourceDoc) => `---\n${d.url ? `url: ${d.url}\n` : "\n"}---\n${d.body}`;

export async function importSources(ctx: KindCtx, a: KindArgs): Promise<KindOutcome> {
  const now = ctx.now ?? Date.now;
  const t0 = now();
  if (!ctx.user.isAdmin) return { ok: false, error: ADMIN_ONLY("원자료 등록") };
  if (!a.subjectId) return { ok: false, error: "kind=source 는 subject_id 가 필요합니다 (list_subjects)." };
  const subjectId = a.subjectId;
  if (!UUID.test(subjectId) || !(await ctx.catalog.getSubject(subjectId))) return { ok: false, error: SUBJECT_MISSING };
  const docs: SourceDoc[] = [];
  const unitIds: (string | null)[] = [];
  const problems: { index: number; error: string }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < a.documents.length; i++) {
    const r = readSourceDoc(a.documents[i], subjectId);
    if ("error" in r) {
      problems.push({ index: i + 1, error: r.error });
      continue;
    }
    if (seen.has(r.doc.title)) problems.push({ index: i + 1, error: `title "${r.doc.title}" 이 같은 호출 안에서 겹칩니다 (나중 것이 앞의 것을 교체해 버립니다).` });
    seen.add(r.doc.title);
    let unitId: string | null = null;
    if (r.doc.unitPath.length) {
      const plan = await ctx.catalog.planUnitPaths(subjectId, [r.doc.unitPath]);
      if (!plan.ok) return { ok: false, error: plan.error };
      unitId = plan.data[0].unitId;
      if (!unitId) problems.push({ index: i + 1, error: `unit_path "${pathTextOf(r.doc.unitPath)}" 에 맞는 기존 단원이 없습니다 (없는 부분: ${plan.data[0].missing.join(" > ")}). list_units 의 path 를 쓰거나 kind=unit 으로 먼저 만드세요.` });
    }
    docs.push(r.doc);
    unitIds.push(unitId);
  }
  if (problems.length) return problemsOut(problems);
  const existing = new Set((await ctx.knowledge.listSources(subjectId)).map((s) => s.title));
  const results = docs.map((d, i) => ({ index: i + 1, title: d.title, action: existing.has(d.title) ? ("replace" as const) : ("create" as const), unit_path: d.unitPath.length ? pathTextOf(d.unitPath) : null, url: d.url, chunks: chunkText(d.body).length }));
  if (a.mode === "check") return { ok: true, body: { mode: "check", saved: 0, embed: a.embed, results } };

  const out: (Record<string, unknown> & { source_id?: string })[] = [];
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    // 도구 전체 제한(45초)을 넘기면 타임아웃 뒤에도 등록이 이어져 몇 편이 저장됐는지 알 수 없다 → 예산을 넘기면 남은 문서는 등록하지 않는다
    if (now() - t0 > EMBED_TOTAL_BUDGET_MS) {
      out.push({ ...results[i], ok: false, error: "시간 제한으로 건너뜀. 이 문서만 다시 보내세요" });
      continue;
    }
    const r = await ctx.knowledge.registerSource({ subjectId, filename: `${d.title}.md`, bytes: new TextEncoder().encode(registerText(d)), kind: "note", unitId: unitIds[i], exact: true, embed: false });
    if (!r.ok) out.push({ ...results[i], ok: false, error: r.error });
    else if (r.data.status !== "source") out.push({ ...results[i], ok: false, error: r.data.message });
    else out.push({ ...results[i], ok: true, source_id: r.data.sourceId });
  }
  if (a.embed) {
    for (const o of out) {
      if (!o.source_id) continue;
      const left = EMBED_TOTAL_BUDGET_MS - (now() - t0);
      if (left < MIN_EMBED_SLICE_MS) {
        o.embedded = 0;
        o.remaining_chunks = o.chunks;
        continue;
      }
      const p = await ctx.knowledge.embedPending({ sourceId: o.source_id }, { budgetMs: left });
      o.embedded = p.done;
      // 실패해도 embedPending 이 실제로 저장한 개수(done)를 주므로 그만큼은 잔여에서 뺀다
      o.remaining_chunks = p.skipped ? o.chunks : p.failed ? Math.max(Number(o.chunks) - p.done, 0) : p.total - p.done;
      if (p.skipped) o.embed_note = "임베딩 제공자가 설정되어 있지 않아 임베딩하지 않았습니다.";
      if (p.failed) o.embed_note = `임베딩 실패: ${p.failed}`;
    }
  }
  const saved = out.filter((o) => o.ok).length;
  const embedLeft = a.embed ? out.reduce((n, o) => n + (typeof o.remaining_chunks === "number" ? o.remaining_chunks : 0), 0) : null;
  const body = {
    mode: "commit",
    saved,
    failed: out.length - saved,
    embed: a.embed,
    ...(embedLeft ? { remaining_chunks: embedLeft, note: "임베딩이 남았습니다. 서버에서 npm run cli -- sources embed \"<과목>\" 로 남은 조각을 채웁니다 (이미 한 것은 건너뜁니다)." } : {}),
    results: out,
  };
  return { ok: true, body, partial: saved < out.length };
}
