import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 문항 본문 형식 (D-022, catalog C8). catalog.questions.format: 기본값·check 제약·apply_import 왕복·updateQuestion·본문 점검.
 */
describe("catalog.questions.format", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let api: ReturnType<typeof makeCatalogApi>;
  let userApi: ReturnType<typeof makeCatalogApi>;
  let setId = "";

  beforeAll(async () => {
    subject = await tempSubject("restricted");
    const a = await userDb("format-admin@test.local", undefined, { admin: true });
    api = makeCatalogApi(a.db, { id: a.id, email: "format-admin@test.local", displayName: null, isAdmin: true, aiLimit: null } satisfies CurrentUser, { ai: null });
    const u = await userDb("format-user@test.local");
    userApi = makeCatalogApi(u.db, { id: u.id, email: "format-user@test.local", displayName: null, isAdmin: false, aiLimit: null } satisfies CurrentUser, { ai: null });
    const { data, error } = await serviceDb().schema("catalog").from("question_sets").insert({ subject_id: subject.id, title: "형식 시험" }).select("id").single();
    if (error) throw error;
    setId = data.id;
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  const rowsOf = async () => {
    const { data, error } = await serviceDb().schema("catalog").from("questions").select("id, prompt, format").eq("subject_id", subject.id).order("prompt");
    if (error) throw error;
    return data!;
  };

  it("C8 열을 지정하지 않으면 markdown, plain 은 저장되고 그 밖의 값은 check 제약에 막힌다", async () => {
    const db = serviceDb().schema("catalog").from("questions");
    const base = { subject_id: subject.id, set_id: setId, ord: 1, choice_count: 4, correct_choice: 1 };
    const d = await db.insert({ ...base, prompt: "fmt-default" }).select("format").single();
    expect(d.error).toBeNull();
    expect(d.data!.format).toBe("markdown");
    const p = await db.insert({ ...base, prompt: "fmt-plain", format: "plain" }).select("format").single();
    expect(p.data!.format).toBe("plain");
    const bad = await db.insert({ ...base, prompt: "fmt-bad", format: "html" });
    expect(bad.error?.message).toMatch(/questions_format_check|check constraint/);
    await db.delete().in("prompt", ["fmt-default", "fmt-plain"]);
  });

  const q = (prompt: string, patch: Record<string, unknown> = {}) => ({
    subject: subject.name,
    unit_path: ["형식"],
    prompt,
    correct_choice: 1,
    choices: ["가", "나", "다", "라"],
    ...patch,
  });

  it("C8 apply_import 왕복: format 을 주면 그 값, 없으면 새 문항 markdown · 덮어쓰기는 기존 값 유지", async () => {
    const r1 = await api.importQuestions({ mode: "commit", questions: [q("A 질문", { format: "plain" }), q("B 질문"), q("C 질문", { format: "markdown" })] });
    if (!r1.ok) throw new Error(r1.error);
    expect((await rowsOf()).map((r) => [r.prompt, r.format])).toEqual([["A 질문", "plain"], ["B 질문", "markdown"], ["C 질문", "markdown"]]);

    // 다시 반입 (같은 단원·같은 질문 → 덮어쓰기)
    const r2 = await api.importQuestions({ mode: "commit", questions: [q("A 질문"), q("B 질문", { format: "plain" }), q("C 질문", { format: null })] });
    if (!r2.ok) throw new Error(r2.error);
    expect(r2.data.results?.[0]).toMatchObject({ inserted: 0, updated: 3 });
    expect((await rowsOf()).map((r) => [r.prompt, r.format])).toEqual([["A 질문", "plain"], ["B 질문", "plain"], ["C 질문", "markdown"]]);

    // 읽기 모델(Question)에도 실린다
    const ids = (await rowsOf()).map((r) => r.id);
    expect((await api.questionsByIds(ids)).map((x) => x.format)).toEqual(["plain", "plain", "markdown"]);
  });

  it("apply_import 를 직접 부를 때 모르는 format 은 거부 (아무것도 저장 안 됨)", async () => {
    const before = (await rowsOf()).length;
    const payload = {
      subject_id: subject.id,
      set: { id: null, title: "bad", source_filename: null, created_by: null },
      inserts: [{ ord: 1, prompt: "bad fmt", correct_choice: 1, format: "html", choices: [1, 2, 3, 4].map((o) => ({ ord: o, text: `c${o}`, explanation: null })) }],
      updates: [],
    };
    const res = await serviceDb().schema("catalog").rpc("apply_import", { p_payload: Buffer.from(JSON.stringify(payload), "utf8").toString("base64") });
    expect(res.error?.message).toContain("format");
    expect((await rowsOf()).length).toBe(before);
  });

  it("C8 updateQuestion 으로 plain ↔ markdown 전환 (관리자만, RLS)", async () => {
    const c = (await rowsOf()).find((r) => r.prompt === "C 질문")!;
    expect(await api.updateQuestion({ id: c.id, format: "plain" })).toEqual({ ok: true, data: undefined });
    expect((await rowsOf()).find((r) => r.id === c.id)!.format).toBe("plain");
    expect((await userApi.updateQuestion({ id: c.id, format: "markdown" })).ok).toBe(false);
    expect((await rowsOf()).find((r) => r.id === c.id)!.format).toBe("plain");
    expect((await api.updateQuestion({ id: c.id, format: "markdown" })).ok).toBe(true);
    expect((await rowsOf()).find((r) => r.id === c.id)!.format).toBe("markdown");
  });

  it("D-022 auditMarkdown: 이 과목의 깨짐·경고·울타리 없는 코드를 찾고 plain 문항은 건너뛴다", async () => {
    const r0 = await api.importQuestions({
      mode: "commit",
      questions: [
        q("2*3*4 의 값은?"),
        q("다음 코드의 출력은?\nint main() {\n  return 0;\n}"),
        q("# 주석 처럼 보이는 줄", { format: "plain" }),
      ],
    });
    if (!r0.ok) throw new Error(r0.error);
    const r = await api.auditMarkdown({ subjectId: subject.id });
    if (!r.ok) throw new Error(r.error);
    const ids = new Map((await rowsOf()).map((x) => [x.prompt.split("\n")[0], x.id]));
    expect(r.data.probed).toBe(true);
    // 울타리 없는 코드의 줄 머리 들여쓰기("  return 0;")는 화면에서 사라지므로 깨짐이기도 하다 (리뷰 I-4b)
    expect(r.data.brokenQuestionIds.sort()).toEqual([ids.get("2*3*4 의 값은?"), ids.get("다음 코드의 출력은?")].sort());
    expect(r.data.codeUnfencedQuestionIds).toEqual([ids.get("다음 코드의 출력은?")]);
    expect(r.data.subjects).toHaveLength(1);
    expect(r.data.subjects[0]).toMatchObject({ subjectId: subject.id, questions: 6, plain: 3, brokenQuestions: 2, codeUnfencedQuestions: 1 });
    expect((await userApi.auditMarkdown({ subjectId: subject.id })).ok).toBe(false);
  });

  it("D-022 auditMarkdown: 500개 넘는 문항도 id 키셋으로 끝까지 읽고(빠짐·겹침 없음), 힌트도 보며, 결과는 세트·순번 순", async () => {
    const big = await tempSubject("restricted");
    try {
      const { data: set, error: se } = await serviceDb().schema("catalog").from("question_sets").insert({ subject_id: big.id, title: "많은 문항" }).select("id").single();
      if (se) throw se;
      const n = 520;
      // 순번을 거꾸로 넣어 id 순과 순번 순이 다르게 한다. 순번 1·2 문항만 경고가 있다 (힌트 · 질문)
      const rows = Array.from({ length: n }, (_, i) => ({
        subject_id: big.id, set_id: set.id, ord: n - i, choice_count: 4, correct_choice: 1,
        prompt: n - i === 2 ? "# 둘째" : `평범한 질문 ${i}`,
        hint: n - i === 1 ? "* 단, 예외" : null,
      }));
      const { error } = await serviceDb().schema("catalog").from("questions").insert(rows);
      if (error) throw error;
      const r = await api.auditMarkdown({ subjectId: big.id });
      if (!r.ok) throw new Error(r.error);
      expect(r.data.subjects[0]).toMatchObject({ questions: n, plain: 0 });
      const places = r.data.findings.map((f) => [f.place, f.kind, f.excerpt]);
      expect(places[0]).toEqual(["힌트", "broken", "* 단, 예외"]); // 순번 1 이 먼저
      expect(places.filter((x) => x[0] === "질문" && x[2] === "# 둘째").length).toBeGreaterThan(0);
      expect(r.data.brokenQuestionIds).toHaveLength(2);
    } finally {
      await big.cleanup();
    }
  });
});
