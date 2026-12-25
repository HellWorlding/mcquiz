import { describe, expect, it } from "vitest";
import { err } from "@/shared/result";
import { fakeDeps, makeQuestion, stat, user } from "./fakes.test-util";
import type { SavedBoxRow } from "./saved-box";
import { dismiss, markSaved, savedBox, savedBoxIds, savedBoxSummary, savedIdsFor, undismiss } from "./saved-box";
import { listNotes, notesFor, saveNote } from "./notes";

const qs = ["q1", "q2", "q3", "q4"].map((id) => makeQuestion(id));

describe("저장함 표시", () => {
  it("게스트는 거부", async () => {
    const { deps } = fakeDeps(null);
    expect((await markSaved(deps, "q1", true)).ok).toBe(false);
    expect((await dismiss(deps, ["q1"])).ok).toBe(false);
    expect((await undismiss(deps, ["q1"])).ok).toBe(false);
    expect(await savedIdsFor(deps, ["q1"])).toEqual([]);
  });
  it("저장·취소, 빼기·되돌리기 (중복 제거, 빈 목록은 0)", async () => {
    const { deps, st } = fakeDeps(user);
    await markSaved(deps, "q1", true);
    expect(await savedIdsFor(deps, ["q1", "q2"])).toEqual(["q1"]);
    await markSaved(deps, "q1", false);
    expect(await savedIdsFor(deps, ["q1"])).toEqual([]);
    expect(await dismiss(deps, ["q1", "q1", "q2"])).toEqual({ ok: true, data: 2 });
    expect(st.marks.filter((m) => m.kind === "dismissed")).toHaveLength(2);
    expect(await dismiss(deps, [])).toEqual({ ok: true, data: 0 });
    expect(await undismiss(deps, ["q1"])).toEqual({ ok: true, data: 1 });
    expect(st.marks.filter((m) => m.kind === "dismissed").map((m) => m.questionId)).toEqual(["q2"]);
  });
});

type OkIds = { ok: true; data: { ids: string[] } };
describe("savedBox / savedBoxIds", () => {
  it("저장소 조회가 던지면 예외 대신 err", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats: [] });
    deps.stats.questionStats = async () => {
      throw new Error("db down");
    };
    expect(await savedBoxIds(deps, "S", "weak")).toEqual({ ok: false, error: "db down" });
    expect(await savedBox(deps, "S", "weak")).toEqual({ ok: false, error: "db down" });
  });
  const stats = [stat("q1", { attemptCount: 2, wrongCount: 2, wrongAfter: true }), stat("q2", { attemptCount: 1, lastCorrect: true }), stat("q3", { saved: true })];
  it("weak: 많이 틀린 순, 본문·집계·메모", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats, notes: [{ userId: "u1", questionId: "q3", content: "메모", updatedAt: "t" }] });
    const rows = (await savedBox(deps, "S", "weak") as { ok: true; data: SavedBoxRow[] }).data;
    expect(rows.map((r) => r.question.id)).toEqual(["q1", "q3"]);
    expect(rows[1].note).toBe("메모");
    expect(rows[0].stat.wrongCount).toBe(2);
  });
  it("all 은 과목 전체(안 푼 문항은 빈 집계), unsolved 는 안 푼 것만", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats });
    const all = (await savedBox(deps, "S", "all") as { ok: true; data: SavedBoxRow[] }).data;
    expect(all.map((r) => r.question.id)).toEqual(["q1", "q2", "q3", "q4"]);
    expect(all[3].stat.attemptCount).toBe(0);
    expect((await savedBoxIds(deps, "S", "unsolved") as OkIds).data.ids).toEqual(["q3", "q4"]); // 직접 저장만 한 q3 도 안 푼 문항
  });
  it("unitId 로 범위를 좁힌다", async () => {
    const { deps } = fakeDeps(user, { questions: qs.map((q) => (q.id === "q1" ? { ...q, unit_id: "unitB" } : q)), stats });
    expect((await savedBoxIds(deps, "S", "weak", { unitId: "unitA" }) as OkIds).data.ids).toEqual(["q3"]);
    expect((await savedBoxIds(deps, "S", "all", { unitId: "unitB" }) as OkIds).data.ids).toEqual(["q1"]);
  });
  it("개념 확인 문항: 단원을 골라도 약한 문항에 남고, 전체에는 안 푼 것도 들어간다 (D-054)", async () => {
    const all = [...qs, makeQuestion("c1"), makeQuestion("c2")];
    const withCheck = [...stats, stat("c1", { kind: "check", setId: null, attemptCount: 1, wrongCount: 1, wrongAfter: true })];
    const { deps } = fakeDeps(user, { questions: all, stats: withCheck, checkIds: ["c1", "c2"] });
    expect((await savedBoxIds(deps, "S", "weak") as OkIds).data.ids).toContain("c1");
    expect((await savedBoxIds(deps, "S", "weak", { unitId: "unitA" }) as OkIds).data.ids).toContain("c1");
    for (const opts of [{}, { unitId: "unitA" }]) {
      const ids = (await savedBoxIds(deps, "S", "all", opts) as OkIds).data.ids;
      expect([...ids].sort()).toEqual(["c1", "c2", "q1", "q2", "q3", "q4"]);
    }
  });
  it("includeCheck=false 면 개념 확인 기록을 어느 필터에서도 뺀다 (MCP 기본)", async () => {
    const all = [...qs, makeQuestion("c1")];
    const withCheck = [...stats, stat("c1", { kind: "check", setId: null, attemptCount: 1, wrongCount: 1, wrongAfter: true })];
    const { deps } = fakeDeps(user, { questions: all, stats: withCheck, checkIds: ["c1"] });
    for (const f of ["all", "weak", "wrong"] as const) {
      expect((await savedBoxIds(deps, "S", f, { includeCheck: false }) as OkIds).data.ids).not.toContain("c1");
    }
    expect((await savedBoxIds(deps, "S", "weak", { includeCheck: true }) as OkIds).data.ids).toContain("c1");
  });
  it("게스트는 빈 목록·null 요약", async () => {
    const { deps } = fakeDeps(null, { questions: qs, stats });
    expect(await savedBox(deps, "S", "weak")).toEqual({ ok: true, data: [] });
    expect(await savedBoxSummary(deps, "S")).toBeNull();
  });
  it("세트 목록 조회가 던져도 요약은 뜬다(세트 없이)", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats });
    deps.catalog.listSets = async () => err("db down");
    const s = await savedBoxSummary(deps, "S", { bySet: true });
    expect(s?.items.map((i) => i.questionId)).toEqual(["q1", "q3"]);
    expect(s?.bySet.every((r) => r.label !== "세트 1")).toBe(true); // 세트 이름을 몰라 일반 이름으로
  });
  it("요약", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats });
    const s = await savedBoxSummary(deps, "S");
    expect(s?.items.map((i) => i.questionId)).toEqual(["q1", "q3"]);
    expect(s?.bySet[0].label).toBe("세트 1");
  });
});

describe("메모", () => {
  it("게스트는 guest, 저장/삭제", async () => {
    expect(await saveNote(fakeDeps(null).deps, "q1", "x")).toEqual({ ok: true, data: "guest" });
    const { deps } = fakeDeps(user, { questions: qs });
    expect(await saveNote(deps, "q1", "  내용 ")).toEqual({ ok: true, data: "saved" });
    expect(await notesFor(deps, ["q1"])).toEqual(new Map([["q1", "내용"]]));
    expect(await saveNote(deps, "q1", "   ")).toEqual({ ok: true, data: "deleted" });
    expect(await notesFor(deps, ["q1"])).toEqual(new Map());
  });
  it("listNotes: 과목으로 거르고 단원 라벨·번호 라벨을 붙인다", async () => {
    const { deps } = fakeDeps(user, {
      questions: [...qs, makeQuestion("z9", { subject_id: "T", unit_id: null, format: "plain" })],
      units: [{ id: "unitA", parent_id: null, no: 1, title: "기초", sort: 0, priority: null }],
    });
    await saveNote(deps, "q2", "둘");
    await saveNote(deps, "z9", "다른 과목");
    const mine = await listNotes(deps, "S");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ questionId: "q2", unitLabel: "1강 - 기초", noLabel: "1강 2번", correctTexts: ["가"], correctExplanations: [], groupId: null });
    expect((await listNotes(deps, null)).map((n) => n.questionId).sort()).toEqual(["q2", "z9"]);
    expect((await listNotes(deps, null)).find((n) => n.questionId === "z9")?.unitLabel).toBe("단원 없음");
    // D-022 본문 형식이 메모 항목에 실린다
    expect((await listNotes(deps, null)).map((n) => [n.questionId, n.format]).sort()).toEqual([["q2", "markdown"], ["z9", "plain"]]);
  });
  it("listNotes: 복수 정답 문항은 정답 선지 글·해설을 ord 순으로 모두 싣는다 (정답 없음은 빈 목록)", async () => {
    const multi = makeQuestion("q7", { correct_choice: null, choices: [3, 1, 2].map((ord) => ({ ord, text: `선지 ${ord}`, explanation: ord === 3 ? "셋" : null, is_correct: ord !== 2 })) });
    const none = makeQuestion("q8", { correct_choice: null });
    const { deps } = fakeDeps(user, { questions: [multi, none] });
    await saveNote(deps, "q7", "복수");
    await saveNote(deps, "q8", "없음");
    const byId = new Map((await listNotes(deps, null)).map((n) => [n.questionId, n]));
    expect(byId.get("q7")).toMatchObject({ correctTexts: ["선지 1", "선지 3"], correctExplanations: ["셋"] });
    expect(byId.get("q8")).toMatchObject({ correctTexts: [], correctExplanations: [] });
  });
});
