/**
 * slugs export [--missing] [--out <경로>]   주소 키워드 초안용 목록 → content/slugs/ (git 제외: 제한 과목 이름이 들어 있다)
 * slugs apply <파일.json> [--check]          승인된 키워드를 적힌 id 에만 넣는다. --check 는 형식·겹침·개수만 보고 쓰지 않는다
 * 키워드 값은 저장소·마이그레이션에 두지 않는다(제한 과목 이름과 그 영어 번역이 공개 저장소에 남지 않게, 주소 1/4).
 * 바뀐 키워드의 옛 값은 DB 트리거가 catalog.slug_history 에 남긴다.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { allRows } from "@/shared/paginate";
import { checkSlugPlan, slugBase, uniqueSlug, type SlugChange, type SlugKind, type SlugRow } from "@/contexts/catalog";
import { cliDeps, type Cli } from "./_deps";
import { fail, parseArgs, summary } from "./_io";

const USAGE = `사용법:
  slugs export [--missing] [--out <경로>]
  slugs apply <파일.json> [--check]`;

const GROUPS = { category: "categories", subject: "subjects", unit: "units", lesson: "lessons" } as const satisfies Record<SlugKind, string>;
type Group = (typeof GROUPS)[SlugKind];
const KINDS = Object.keys(GROUPS) as SlugKind[];

type Item = SlugRow & { name: string; no: number | null; parent: string | null; sort: number };

/**
 * 네 표를 끝까지 읽어 종류·범위·이름·부모를 붙인다 (service role 이라 제한 과목도 모두).
 * 개인 과목과 그 단원·레슨은 뺀다: 이름이 다른 사용자의 데이터이고, 키워드는 트리거가 my- 로 만든다(공개·제한 과목과 겹칠 수 없다).
 */
async function load(cli: Cli): Promise<Item[]> {
  const cat = cli.db.schema("catalog");
  const [cats, subs, units, lessons] = await Promise.all([
    allRows((a, b) => cat.from("categories").select("id, name, slug, sort").order("id").range(a, b)),
    allRows((a, b) => cat.from("subjects").select("id, name, slug, category_id").is("owner_id", null).order("id").range(a, b)),
    allRows((a, b) => cat.from("units").select("id, subject_id, parent_id, title, no, slug, sort").order("id").range(a, b)),
    allRows((a, b) => cli.db.schema("curriculum").from("lessons").select("id, subject_id, unit_id, title, slug").order("id").range(a, b)),
  ]);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const subName = new Map(subs.map((s) => [s.id, s.name]));
  const shared = { units: units.filter((u) => subName.has(u.subject_id)), lessons: lessons.filter((l) => subName.has(l.subject_id)) };
  const unitTitle = new Map(shared.units.map((u) => [u.id, u.title]));
  return [
    ...cats.map((c) => ({ kind: "category" as const, id: c.id, scope: "", slug: c.slug, name: c.name, no: null, parent: null, sort: c.sort })),
    ...subs.map((s) => ({ kind: "subject" as const, id: s.id, scope: "", slug: s.slug, name: s.name, no: null, parent: s.category_id ? (catName.get(s.category_id) ?? null) : null, sort: 0 })),
    ...shared.units.map((u) => ({
      kind: "unit" as const, id: u.id, scope: `${u.subject_id}:${u.parent_id ?? ""}`, slug: u.slug, name: u.title, no: u.no, sort: u.sort,
      parent: [subName.get(u.subject_id), u.parent_id ? unitTitle.get(u.parent_id) : null].filter(Boolean).join(" > "),
    })),
    ...shared.lessons.map((l) => ({ kind: "lesson" as const, id: l.id, scope: l.unit_id, slug: l.slug, name: l.title, no: null, sort: 0, parent: `${subName.get(l.subject_id) ?? ""} > ${unitTitle.get(l.unit_id) ?? ""}` })),
  ];
}

/** 지금 키워드가 없으면 규칙대로 제안한다 (같은 범위의 지금 키워드·앞선 제안과 겹치지 않게) */
function suggest(items: Item[]): Map<string, string> {
  const used = new Set(items.filter((i) => i.slug).map((i) => `${i.kind}|${i.scope}|${i.slug}`));
  const out = new Map<string, string>();
  for (const i of items) {
    if (i.slug) continue;
    const s = uniqueSlug(slugBase(i.kind, { name: i.name, no: i.no, id: i.id }), (c) => used.has(`${i.kind}|${i.scope}|${c}`));
    used.add(`${i.kind}|${i.scope}|${s}`);
    out.set(i.id, s);
  }
  return out;
}

async function runExport(cli: Cli, missingOnly: boolean, out: string | undefined) {
  const items = (await load(cli)).sort((a, b) => (a.parent ?? "").localeCompare(b.parent ?? "") || a.sort - b.sort || a.name.localeCompare(b.name));
  const suggested = suggest(items);
  const doc = Object.fromEntries(KINDS.map((k) => [GROUPS[k], items
    .filter((i) => i.kind === k && (!missingOnly || !i.slug))
    .map((i) => ({ id: i.id, kind: i.kind, name: i.name, parent: i.parent, current: i.slug, slug: i.slug ?? suggested.get(i.id) }))]));
  const path = out ?? join("content", "slugs", `slugs_${new Date().toISOString().slice(0, 10)}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  summary(`${path} (${KINDS.map((k) => `${GROUPS[k]} ${(doc[GROUPS[k]] as unknown[]).length}`).join(", ")}${missingOnly ? ", 키워드 없는 것만" : ""})`);
}

/** 파일 → (종류, id, 키워드). slug 가 null·빈 값인 줄은 건너뛴다 */
function readPlan(file: string): { plan: { kind: SlugKind; id: string; slug: string }[]; skipped: number } {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return fail(`${file} 을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!doc || typeof doc !== "object") fail("JSON 맨 위는 { categories, subjects, units, lessons } 객체여야 합니다.");
  const plan: { kind: SlugKind; id: string; slug: string }[] = [];
  let skipped = 0;
  for (const kind of KINDS) {
    const list = (doc as Record<Group, unknown>)[GROUPS[kind]] ?? [];
    if (!Array.isArray(list)) fail(`${GROUPS[kind]} 는 배열이어야 합니다.`);
    for (const e of list as { id?: unknown; slug?: unknown }[]) {
      if (typeof e?.id !== "string") fail(`${GROUPS[kind]} 의 항목에 id 가 없습니다.`);
      if (typeof e.slug === "string" && e.slug !== "") plan.push({ kind, id: e.id, slug: e.slug });
      else skipped++;
    }
  }
  return { plan, skipped };
}

async function write(cli: Cli, kind: SlugKind, id: string, slug: string | null) {
  const cat = cli.db.schema("catalog");
  const r =
    kind === "category" ? await cat.from("categories").update({ slug }).eq("id", id)
    : kind === "subject" ? await cat.from("subjects").update({ slug }).eq("id", id)
    : kind === "unit" ? await cat.from("units").update({ slug }).eq("id", id)
    : await cli.db.schema("curriculum").from("lessons").update({ slug }).eq("id", id);
  if (r.error) fail(`${kind} ${id} → ${slug}: ${r.error.message}`);
}

async function inBatches(changes: SlugChange[], run: (c: SlugChange) => Promise<void>) {
  for (let i = 0; i < changes.length; i += 10) await Promise.all(changes.slice(i, i + 10).map(run));
}

async function runApply(cli: Cli, file: string, check: boolean) {
  const { plan, skipped } = readPlan(file);
  const items = await load(cli);
  const r = checkSlugPlan(items, plan);
  const counts = KINDS.map((k) => `${GROUPS[k]} ${r.changes.filter((c) => c.kind === k).length}`).join(", ");
  console.log(`바꿀 것 ${r.changes.length} (${counts}) · 그대로 ${r.unchanged} · 건너뜀(slug 없음) ${skipped}`);
  if (r.errors.length) {
    for (const e of r.errors.slice(0, 30)) console.error(`  ${e}`);
    fail(`문제 ${r.errors.length}개${r.errors.length > 30 ? " (앞 30개만 보임)" : ""}. 고친 뒤 다시 --check 하세요.`);
  }
  if (check) return summary("검사만 했습니다 (--check). 쓰지 않았습니다.");

  // 맞바꾸기·이어 바꾸기: 다른 항목이 가져갈 키워드를 쥔 항목은 먼저 비운다 (옛 값은 트리거가 기록)
  const scopeOf = new Map(items.map((i) => [`${i.kind}:${i.id}`, i.scope]));
  const targets = new Set(r.changes.map((c) => `${c.kind}|${scopeOf.get(`${c.kind}:${c.id}`)}|${c.to}`));
  const holders = r.changes.filter((c) => c.from && targets.has(`${c.kind}|${scopeOf.get(`${c.kind}:${c.id}`)}|${c.from}`));
  await inBatches(holders, (c) => write(cli, c.kind, c.id, null));
  await inBatches(r.changes, (c) => write(cli, c.kind, c.id, c.to));
  summary(`키워드 ${r.changes.length}개를 넣었습니다 (${counts}).`);
}

export async function run(argv: string[]): Promise<void> {
  const [sub, ...rest] = argv;
  const p = parseArgs(rest, ["out"]);
  if (sub === "export") return runExport(await cliDeps({ ai: false }), p.flags.has("missing"), p.options.out);
  if (sub === "apply") {
    const [file] = p.positional;
    if (!file) fail(`slugs apply 에는 JSON 파일이 필요합니다.\n${USAGE}`);
    return runApply(await cliDeps({ ai: false }), file, p.flags.has("check"));
  }
  fail(`slugs 하위 명령이 올바르지 않습니다.\n${USAGE}`);
}
