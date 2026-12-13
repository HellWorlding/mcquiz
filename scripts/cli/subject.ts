/**
 * subject create "<과목>" [public|restricted]
 * subject visibility "<과목>" public|restricted
 * subject exam-only "<과목>" [--off]
 * subject category list
 * subject category create "<대분류>"
 * subject category rename "<대분류>" "<새 이름>"
 * subject category delete "<대분류>"
 * subject category assign "<과목>" "<대분류>" | --none
 * subject short-name "<과목>" "<짧은 이름>" | --clear
 * subject grant "<과목>" <이메일>
 * subject revoke "<과목>" <이메일>
 * subject admin <이메일> [--off]
 */
import { grantMember, revokeMember } from "@/contexts/access";
import { setAdmin } from "@/contexts/access";
import { subjectLabel } from "@/contexts/catalog";
import { cliDeps, findSubject, type Cli } from "./_deps";
import { fail, parseArgs, summary } from "./_io";

const USAGE = `사용법:
  subject create "<과목>" [public|restricted]
  subject visibility "<과목>" public|restricted
  subject exam-only "<과목>" [--off]
  subject category list
  subject category create "<대분류>"
  subject category rename "<대분류>" "<새 이름>"
  subject category delete "<대분류>"
  subject category assign "<과목>" "<대분류>" | --none
  subject short-name "<과목>" "<짧은 이름>" | --clear
  subject grant "<과목>" <이메일>
  subject revoke "<과목>" <이메일>
  subject admin <이메일> [--off]`;

const toVisibility = (raw: string | undefined, fallback: "public" | "restricted" | null) => {
  if (raw === undefined) return fallback ?? fail("public 또는 restricted 를 지정하세요.");
  if (raw !== "public" && raw !== "restricted") return fail(`가시성은 public 또는 restricted 여야 합니다 (받은 값: ${raw}).`);
  return raw;
};

/** 대분류 이름(정확히 일치) → 대분류. 없으면 안내 후 종료 코드 1 */
async function findCategory(cli: Cli, name: string) {
  const n = name.trim();
  const found = (await cli.catalog.listCategories()).find((c) => c.name === n);
  if (!found) return fail(`대분류 "${n}" 이 없습니다. 먼저 만드세요: npm run cli -- subject category create "${n}"`);
  return found;
}

/** subject category <list|create|rename|delete|assign> */
async function category(argv: string[]): Promise<void> {
  const [verb, ...rest] = argv;
  const p = parseArgs(rest);
  const [a, b] = p.positional;
  const cli = await cliDeps({ ai: false });

  if (verb === "list") {
    const [categories, subjects] = await Promise.all([cli.catalog.listCategories(), cli.catalog.listSubjects()]);
    const shared = subjects.filter((s) => s.visibility !== "personal");
    const line = (s: (typeof shared)[number]) => `    - ${s.name}${s.shortName ? ` (짧은 이름: ${subjectLabel(s)})` : ""} [${s.visibility}]`;
    for (const c of categories) {
      console.log(`${c.sort}. ${c.name}`);
      for (const s of shared.filter((x) => x.categoryId === c.id)) console.log(line(s));
    }
    const loose = shared.filter((s) => !s.categoryId);
    if (loose.length) {
      console.log("(대분류 없음 — 화면에서는 기타)");
      for (const s of loose) console.log(line(s));
    }
    summary(`대분류 ${categories.length}개, 대분류 없는 과목 ${loose.length}개`);
    return;
  }

  if (verb === "create" && a) {
    const existing = (await cli.catalog.listCategories()).find((c) => c.name === a.trim());
    if (existing) {
      summary(`이미 있는 대분류 id=${existing.id}`);
      return;
    }
    const r = await cli.catalog.createCategory({ name: a });
    if (!r.ok) fail(r.error);
    summary(`대분류 생성 "${r.data.name}" (순서 ${r.data.sort}) id=${r.data.id}`);
    return;
  }

  if (verb === "rename" && a && b) {
    const found = await findCategory(cli, a);
    const r = await cli.catalog.renameCategory({ id: found.id, name: b });
    if (!r.ok) fail(r.error);
    summary(`대분류 이름 "${found.name}" → "${b.trim()}"`);
    return;
  }

  if (verb === "delete" && a) {
    const found = await findCategory(cli, a);
    const r = await cli.catalog.deleteCategory({ id: found.id });
    if (!r.ok) fail(r.error);
    summary(`대분류 삭제 "${found.name}" — 그 안의 과목은 대분류 없음이 된다`);
    return;
  }

  if (verb === "assign" && a && (b || p.flags.has("none"))) {
    const subject = await findSubject(cli, a);
    const target = p.flags.has("none") ? null : await findCategory(cli, b);
    const r = await cli.catalog.setSubjectCategory({ subjectId: subject.id, categoryId: target?.id ?? null });
    if (!r.ok) fail(r.error);
    summary(target ? `과목 "${subject.name}" → 대분류 "${target.name}"` : `과목 "${subject.name}" → 대분류 없음`);
    return;
  }

  fail(`subject category 하위 명령이 올바르지 않습니다.\n${USAGE}`);
}

export async function run(argv: string[]): Promise<void> {
  const [sub, ...rest] = argv;
  if (sub === "category") return category(rest);
  const p = parseArgs(rest);
  const [a, b] = p.positional;

  if (sub === "short-name" && a && (b || p.flags.has("clear"))) {
    const cli = await cliDeps({ ai: false });
    const subject = await findSubject(cli, a);
    const r = await cli.catalog.setSubjectShortName({ subjectId: subject.id, shortName: p.flags.has("clear") ? null : b });
    if (!r.ok) fail(r.error);
    summary(p.flags.has("clear") ? `과목 "${subject.name}" 짧은 이름 지움 — 화면은 과목 이름을 쓴다` : `과목 "${subject.name}" 짧은 이름 "${b.trim()}"`);
    return;
  }

  if (sub === "create" && a) {
    const visibility = toVisibility(b, "public");
    const cli = await cliDeps({ ai: false });
    const existing = (await cli.catalog.listSubjects()).find((s) => s.name === a.trim() && s.visibility !== "personal");
    if (existing) {
      summary(`이미 있는 과목 (${existing.visibility}) id=${existing.id}${existing.visibility !== visibility ? ` — 가시성을 바꾸려면: subject visibility "${existing.name}" ${visibility}` : ""}`);
      return;
    }
    const r = await cli.catalog.createSubject(a, visibility);
    if (!r.ok) fail(r.error);
    summary(`과목 생성 (${r.data.visibility}) id=${r.data.id}`);
    return;
  }

  if (sub === "visibility" && a) {
    const visibility = toVisibility(b, null);
    const cli = await cliDeps({ ai: false });
    const subject = await findSubject(cli, a);
    if (subject.visibility === visibility) {
      summary(`이미 ${visibility} 입니다.`);
      return;
    }
    const r = await cli.catalog.setSubjectVisibility(subject.id, visibility);
    if (!r.ok) fail(r.error);
    summary(`가시성 ${subject.visibility} → ${visibility}`);
    return;
  }

  if (sub === "exam-only" && a) {
    const on = !p.flags.has("off");
    const cli = await cliDeps({ ai: false });
    const subject = await findSubject(cli, a);
    if (subject.examOnly === on) {
      summary(`이미 모의고사 전용 ${on ? "켬" : "끔"} 입니다.`);
      return;
    }
    const r = await cli.catalog.setSubjectExamOnly({ id: subject.id, on });
    if (!r.ok) fail(r.error);
    summary(`모의고사 전용 ${on ? "켬 — 과목 화면은 회차만, 일반 퀴즈는 거부" : "끔 — 일반 퀴즈로도 풀 수 있음"}`);
    return;
  }

  if ((sub === "grant" || sub === "revoke") && a && b) {
    const cli = await cliDeps({ ai: false });
    const subject = await findSubject(cli, a);
    if (sub === "grant") {
      const r = await grantMember(cli.access, subject.id, b);
      if (!r.ok) fail(r.error);
      summary(`멤버 부여: ${b} → 과목 id=${subject.id}`);
      return;
    }
    const found = await cli.access.profiles.findByEmail(b);
    if (!found) fail(`${b} 계정이 없습니다.`);
    const r = await revokeMember(cli.access, subject.id, found.id);
    if (!r.ok) fail(r.error);
    summary(`멤버 회수: ${b} → 과목 id=${subject.id}`);
    return;
  }

  if (sub === "admin" && a) {
    const on = !p.flags.has("off");
    const cli = await cliDeps({ ai: false });
    const r = await setAdmin(cli.access, a, on);
    if (!r.ok) fail(r.error);
    summary(`${a} 관리자 ${on ? "지정" : "해제"}`);
    return;
  }

  fail(`subject 하위 명령이 올바르지 않습니다.\n${USAGE}`);
}
