import { describe, expect, it } from "vitest";
import { fakeDeps, makeQuestion, stat, user } from "./fakes.test-util";
import { isFinalRecordError, OTHER_USER_ATTEMPT } from "../domain/unsent-attempts";
import { assembleQuiz, confusedCarryIds, examOnlyBlock, deleteSession, listUnfinishedSessions, recordAttempt, BAD_SELECTION, resolveQuizIds, saveProgress, scopeTitle, startSession, toggleConfused } from "./quiz";

const qs = ["q1", "q2", "q3", "q4", "q5", "q6"].map((id) => makeQuestion(id, { difficulty: id === "q2" || id === "q5" ? "hard" : "medium" }));

describe("모의고사 전용 과목은 일반 퀴즈로 풀 수 없다", () => {
  const exam = (id: string) => makeQuestion(id, { subject_id: "E", set_id: "eset" });
  const init = { questions: [...qs, exam("e1"), exam("e2")], sets: [{ id: "set1", title: "세트 1", subjectId: "S" }, { id: "eset", title: "1회", subjectId: "E" }], collections: [{ id: "ecol", subjectId: "E" }, { id: "mixedcol", subjectId: "S" }], collectionItems: { mixedcol: ["q1", "e1"] }, examOnlySubjects: ["E"] };
  const base = { filter: "all", order: { kind: "seq", offset: 0 }, count: "all" } as const;
  const denied = { ok: false, error: "이 과목은 모의고사로만 풉니다." };
  it("과목·단원·세트·묶음·ids 범위 → 거부", async () => {
    const { deps } = fakeDeps(user, init);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "set", setId: "eset" } })).toEqual(denied);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "subject", subjectId: "E" } })).toEqual(denied);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "units", subjectId: "E", unitIds: ["unitA"] } })).toEqual(denied);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "collection", collectionId: "ecol" } })).toEqual(denied);
    expect(await resolveQuizIds(fakeDeps(null, init).deps, { ...base, scope: { kind: "set", setId: "eset" } })).toEqual(denied);
    // 일반 과목 문항과 섞여 있어도 하나라도 전용이면 거부 (저장함 목록·다시 풀기·이어서 풀기 경로)
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "ids", ids: ["q1", "e1"] } })).toEqual(denied);
    expect(await examOnlyBlock(deps, ["S", "E", null])).toBe(denied.error);
  });
  it("일반 과목의 세트와 ids 범위는 그대로", async () => {
    const { deps } = fakeDeps(user, init);
    const r = await resolveQuizIds(deps, { ...base, scope: { kind: "set", setId: "set1" } });
    expect(r.ok && r.data.total).toBe(6);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "ids", ids: ["q1", "q2"] } })).toEqual({ ok: true, data: { ids: ["q1", "q2"], total: 2 } });
    expect(await examOnlyBlock(deps, ["S", null])).toBeNull();
  });
  it("일반 과목 묶음에 전용 과목 문항이 섞여 있어도 거부 (문항의 과목으로 판단)", async () => {
    const { deps } = fakeDeps(user, init);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "collection", collectionId: "mixedcol" } })).toEqual(denied);
    const admin = fakeDeps({ ...user, isAdmin: true }, init).deps;
    expect((await resolveQuizIds(admin, { ...base, scope: { kind: "collection", collectionId: "mixedcol" } })).ok).toBe(true);
  });

  it("관리자는 전용 과목도 통과 (세트 미리보기)", async () => {
    const { deps } = fakeDeps({ ...user, isAdmin: true }, init);
    expect(await resolveQuizIds(deps, { ...base, scope: { kind: "set", setId: "eset" } })).toEqual({ ok: true, data: { ids: ["e1", "e2"], total: 2 } });
    expect((await resolveQuizIds(deps, { ...base, scope: { kind: "ids", ids: ["e1"] } })).ok).toBe(true);
    expect(await examOnlyBlock(deps, ["E"])).toBeNull();
  });
});

describe("숨긴 단원은 과목 전체·단원 풀기에서만 빠진다 (D-053)", () => {
  const units = [{ id: "unitA", parent_id: null, no: 1, title: "기초", sort: 0, priority: null }, { id: "H", parent_id: null, no: 2, title: "숨김", sort: 1, priority: null }];
  const qsH = qs.map((q) => (q.id === "q5" || q.id === "q6" ? { ...q, unit_id: "H" } : q));
  const hidden = (userId: string) => [{ userId, kind: "unit" as const, targetId: "H", createdAt: "2026-12-24T00:00:00Z" }];
  const run = { order: { kind: "seq", offset: 0 }, count: "all" } as const;
  it("전체(filter all): 숨긴 단원 문항을 뺀다", async () => {
    const { deps } = fakeDeps(user, { questions: qsH, units, hidden: hidden(user.id) });
    const r = await resolveQuizIds(deps, { ...run, scope: { kind: "subject", subjectId: "S" }, filter: "all" });
    expect(r).toEqual({ ok: true, data: { ids: ["q1", "q2", "q3", "q4"], total: 4 } });
  });
  it("틀림 필터는 숨김과 무관하게 기록 그대로", async () => {
    const stats = [stat("q5", { attemptCount: 2, wrongCount: 1, wrongAfter: true, unitId: "H" }), stat("q1", { attemptCount: 1, wrongCount: 1, wrongAfter: true })];
    const { deps } = fakeDeps(user, { questions: qsH, units, hidden: hidden(user.id), stats });
    const r = await resolveQuizIds(deps, { ...run, scope: { kind: "subject", subjectId: "S" }, filter: "wrong" });
    expect(r.ok && r.data.ids.sort()).toEqual(["q1", "q5"]);
  });
  it("약점 섞기는 숨김과 무관하게 저장함 문항을 섞는다", async () => {
    const stats = [stat("q5", { attemptCount: 2, wrongCount: 2, wrongAfter: true, unitId: "H" })];
    const { deps } = fakeDeps(user, { questions: qsH, units, hidden: hidden(user.id), stats });
    const r = await resolveQuizIds(deps, { ...run, scope: { kind: "subject", subjectId: "S" }, filter: "wrong", weakMix: true, count: 20 });
    expect(r.ok && r.data.ids).toContain("q5");
  });
  it("게스트는 숨김의 영향이 없다", async () => {
    const { deps } = fakeDeps(null, { questions: qsH, units, hidden: hidden(user.id) });
    const r = await resolveQuizIds(deps, { ...run, scope: { kind: "subject", subjectId: "S" }, filter: "all" });
    expect(r).toEqual({ ok: true, data: { ids: ["q1", "q2", "q3", "q4", "q5", "q6"], total: 6 } });
  });
});

describe("assembleQuiz (옛 resolveQuiz)", () => {
  it("범위 → 순서대로 offset/count", async () => {
    const { deps } = fakeDeps(user, { questions: qs });
    const r = await resolveQuizIds(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "all", order: { kind: "seq", offset: 2 }, count: 3 });
    expect(r).toEqual({ ok: true, data: { ids: ["q3", "q4", "q5"], total: 6 } });
  });
  it("무작위는 seed 로 결정적", async () => {
    const { deps } = fakeDeps(user, { questions: qs });
    const a = await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "all", order: { kind: "random", seed: 3 }, count: 4 });
    const b = await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "all", order: { kind: "random", seed: 3 }, count: 4 });
    expect(a).toEqual(b);
    expect(a.ok && a.data.length).toBe(4);
  });
  it("D-026 같은 seed + 같은 조건 → 같은 목록·같은 순서 (주소 seed 로 다시 로드해도 같은 세트)", async () => {
    const many = Array.from({ length: 25 }, (_, i) => makeQuestion(`m${String(i).padStart(2, "0")}`));
    const input = { scope: { kind: "subject", subjectId: "S" }, filter: "all", order: { kind: "random", seed: 1234 }, count: 10 } as const;
    const a = await resolveQuizIds(fakeDeps(user, { questions: many }).deps, input);
    // DB 가 다른 순서로 돌려줘도 같다
    const b = await resolveQuizIds(fakeDeps(null, { questions: [...many].reverse() }).deps, input);
    expect(a.ok && a.data.ids).toHaveLength(10);
    expect(b).toEqual(a);
    const c = await resolveQuizIds(fakeDeps(user, { questions: many }).deps, { ...input, order: { kind: "random", seed: 1235 } });
    expect(c.ok && c.data.ids).not.toEqual(a.ok && a.data.ids);
  });
  it("ids 범위는 그대로 (중복 제거); 게스트도 된다", async () => {
    const { deps } = fakeDeps(null, { questions: qs });
    const r = await assembleQuiz(deps, { scope: { kind: "ids", ids: ["q3", "q1", "q3"] }, filter: "all", order: { kind: "seq", offset: 0 }, count: "all" });
    expect(r).toEqual({ ok: true, data: ["q3", "q1"] });
  });
  it("필터 wrong 은 저장함 순서(많이 틀린 순)로, 범위 안의 것만", async () => {
    const stats = [stat("q1", { attemptCount: 2, wrongCount: 1, wrongAfter: true }), stat("q4", { attemptCount: 3, wrongCount: 3, wrongAfter: true }), stat("q6", { attemptCount: 1, wrongCount: 1, wrongAfter: true, unitId: "other" })];
    const { deps } = fakeDeps(user, { questions: qs.map((q) => (q.id === "q6" ? { ...q, unit_id: "other" } : q)), stats });
    const r = await assembleQuiz(deps, { scope: { kind: "units", subjectId: "S", unitIds: ["unitA"] }, filter: "wrong", order: { kind: "seq", offset: 0 }, count: "all" });
    expect(r).toEqual({ ok: true, data: ["q4", "q1"] });
  });
  it("필터가 있으면 게스트는 빈 목록", async () => {
    const { deps } = fakeDeps(null, { questions: qs });
    expect(await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "weak", order: { kind: "seq", offset: 0 }, count: "all" })).toEqual({ ok: true, data: [] });
  });
  it("unsolved 는 안 푼 문항만", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats: [stat("q1", { attemptCount: 1 }), stat("q2", { attemptCount: 2 })] });
    const r = await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "unsolved", order: { kind: "seq", offset: 0 }, count: "all" });
    expect(r).toEqual({ ok: true, data: ["q3", "q4", "q5", "q6"] });
  });
  it("난이도·N회 미만 필터는 순서·개수보다 먼저", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats: [stat("q2", { attemptCount: 2 }), stat("q5", { attemptCount: 1 })] });
    const r = await resolveQuizIds(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "all", order: { kind: "seq", offset: 0 }, count: 10, difficulty: "hard", under: 2 });
    expect(r).toEqual({ ok: true, data: { ids: ["q5"], total: 1 } });
  });
  it("남은 문항 풀기(단원 + under=rounds+1): 그 단원에서 풀이 수가 rounds 이하인 문항만", async () => {
    // 모두 1번 이상 → 1회독. q1·q3 은 2회독도 풀었다 → 남은 것은 q2·q4·q5·q6
    const stats = [stat("q1", { attemptCount: 2 }), stat("q2", { attemptCount: 1 }), stat("q3", { attemptCount: 2 }), stat("q4", { attemptCount: 1 }), stat("q5", { attemptCount: 1 }), stat("q6", { attemptCount: 1 })];
    const { deps } = fakeDeps(user, { questions: qs, stats });
    const r = await resolveQuizIds(deps, { scope: { kind: "units", subjectId: "S", unitIds: ["unitA"] }, filter: "all", order: { kind: "seq", offset: 0 }, count: "all", under: 2 });
    expect(r).toEqual({ ok: true, data: { ids: ["q2", "q4", "q5", "q6"], total: 4 } });
  });
  it("L5 약점 섞어 풀기 (D-007 옛 동작): 저장함 + 안 푼 문항으로 채움, count 를 넘지 않음", async () => {
    const stats = [stat("q1", { attemptCount: 1, wrongCount: 1, wrongAfter: true }), stat("q3", { saved: true })];
    const { deps } = fakeDeps(user, { questions: qs, stats });
    const r = await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "weak", weakMix: true, order: { kind: "random", seed: 1 }, count: 20 });
    // 저장함 q1·q3 + 안 푼 q2·q4·q5·q6 → 모자라서 전부(6개) 들어온다
    expect(r.ok && [...r.data].sort()).toEqual(["q1", "q2", "q3", "q4", "q5", "q6"]);
  });
  it("L5 약점 섞어 풀기 + 난이도: 안 푼 문항 후보에도 난이도를 건다", async () => {
    const stats = [stat("q1", { attemptCount: 1, wrongCount: 1, wrongAfter: true }), stat("q2", { attemptCount: 1, wrongCount: 1, wrongAfter: true })];
    const { deps } = fakeDeps(user, { questions: qs, stats });
    const r = await assembleQuiz(deps, { scope: { kind: "subject", subjectId: "S" }, filter: "weak", weakMix: true, order: { kind: "random", seed: 1 }, count: 20, difficulty: "hard" });
    // hard 는 q2·q5 뿐: 저장함 q2 + 안 푼 q5
    expect(r.ok && [...r.data].sort()).toEqual(["q2", "q5"]);
  });
  it("과목이 없는 범위(set/collection/ids)에 풀이 기록 필터를 걸면 틀린 목록 대신 err", async () => {
    const { deps } = fakeDeps(user, { questions: qs, stats: [stat("q1", { attemptCount: 1 })] });
    for (const filter of ["unsolved", "saved", "weak"] as const) {
      const r = await assembleQuiz(deps, { scope: { kind: "ids", ids: ["q1", "q2"] }, filter, order: { kind: "seq", offset: 0 }, count: "all" });
      expect(r.ok).toBe(false);
    }
    expect((await assembleQuiz(deps, { scope: { kind: "set", setId: "x" }, filter: "all", weakMix: true, order: { kind: "random", seed: 1 }, count: 5 })).ok).toBe(false);
  });
  it("단원 제목", async () => {
    const { deps } = fakeDeps(user, { units: [{ id: "unitA", parent_id: null, no: 3, title: "기초", sort: 0, priority: null }, { id: "unitB", parent_id: null, no: 4, title: "교무", sort: 1, priority: null }] });
    expect(await scopeTitle(deps, { kind: "units", subjectId: "S", unitIds: ["unitA"] }, "단원")).toBe("3강 - 기초");
    expect(await scopeTitle(deps, { kind: "units", subjectId: "S", unitIds: ["unitB", "unitA"] }, "단원")).toBe("3강 - 기초 외 1개");
    expect(await scopeTitle(deps, { kind: "set", setId: "x" }, "세트")).toBe("세트");
  });
});

describe("풀이 기록·진행 상태", () => {
  it("L2 게스트는 저장하지 않고 ok(null)", async () => {
    const { deps, st } = fakeDeps(null);
    expect(await recordAttempt(deps, { questionId: "q1", selectedOrds: [1], confused: false })).toEqual({ ok: true, data: null });
    expect(await saveProgress(deps, { sessionId: null, subjectId: "S", title: "t", questionIds: ["q1"], position: 0, answers: {}, finished: false })).toEqual({ ok: true, data: null });
    expect(st.attempts).toHaveLength(0);
    expect(st.sessions).toHaveLength(0);
  });
  it("다시 보낸 기록의 사용자가 지금 세션 사용자와 다르면 기록하지 않는다 (다른 탭에서 계정 바꿈)", async () => {
    const { deps, st } = fakeDeps(user, { questions: [makeQuestion("q1")] });
    expect(await recordAttempt(deps, { questionId: "q1", selectedOrds: [1], confused: false, expectedUserId: "someone-else" })).toEqual({ ok: false, error: OTHER_USER_ATTEMPT });
    expect(st.attempts).toHaveLength(0);
    expect((await recordAttempt(deps, { questionId: "q1", selectedOrds: [1], confused: false, expectedUserId: user.id })).ok).toBe(true);
    expect(isFinalRecordError(OTHER_USER_ATTEMPT)).toBe(true);
  });
  it("L1 풀이는 추가 전용, elapsedSec 은 0..3600; confused 토글만 바뀐다", async () => {
    const { deps, st } = fakeDeps(user, { questions: [makeQuestion("q1")] });
    const r = await recordAttempt(deps, { questionId: "q1", selectedOrds: [2], confused: false, elapsedSec: 99999 });
    expect(r.ok).toBe(true);
    expect(st.attempts[0]).toMatchObject({ questionId: "q1", selectedOrds: [2], isCorrect: false, elapsedSec: 3600 });
    await toggleConfused(deps, st.attempts[0].id, true);
    expect(st.attempts[0].confused).toBe(true);
    expect(st.attempts).toHaveLength(1);
  });
  it("MA16 채점은 서버(기록 포트)가 선지의 정답 표시로 한다: 클라이언트가 보낸 정오는 무시, 복수 정답은 집합이 같아야 정답", async () => {
    const multi = makeQuestion("q2", { correct_choice: null, choices: [1, 2, 3, 4].map((ord) => ({ ord, text: `${ord}`, explanation: null, is_correct: ord === 1 || ord === 3 })) });
    const { deps, st } = fakeDeps(user, { questions: [makeQuestion("q1"), multi] });
    await recordAttempt(deps, { questionId: "q1", selectedOrds: [2], confused: false, isCorrect: true } as never);
    await recordAttempt(deps, { questionId: "q2", selectedOrds: [3, 1, 3], confused: false });
    await recordAttempt(deps, { questionId: "q2", selectedOrds: [1], confused: false });
    await recordAttempt(deps, { questionId: "q2", selectedOrds: [], confused: true });
    expect(st.attempts.map((a) => [a.selectedOrds, a.isCorrect])).toEqual([[[2], false], [[1, 3], true], [[1], false], [[], null]]);
  });
  it("고른 선지 검사: 모양이 틀리면 저장하지 않고 err, 그 문항의 선지가 아닌 ord 도 err (MA4)", async () => {
    const { deps, st } = fakeDeps(user, { questions: [makeQuestion("q1")] });
    for (const selectedOrds of [[0], [1.5], [11], "1" as never, Array.from({ length: 11 }, (_, i) => i + 1)]) expect((await recordAttempt(deps, { questionId: "q1", selectedOrds, confused: false })).ok).toBe(false);
    expect(await recordAttempt(deps, { questionId: "q1", selectedOrds: [5], confused: false })).toEqual({ ok: false, error: "invalid_choice" });
    // 화면은 이 오류들을 다시 보내지 않는다 (보내지 못한 기록 줄에서 버림)
    expect(isFinalRecordError(BAD_SELECTION) && isFinalRecordError("invalid_choice")).toBe(true);
    expect(st.attempts).toHaveLength(0);
  });
  it("가짜 문항 선지에 is_correct 가 빠지면 조용히 미채점(null)으로 저장되지 않고 err", async () => {
    const bare = { ...makeQuestion("q1"), choices: [{ ord: 1, text: "가", explanation: null }, { ord: 2, text: "나", explanation: null }] };
    const { deps, st } = fakeDeps(user, { questions: [bare] });
    const r = await recordAttempt(deps, { questionId: "q1", selectedOrds: [1], confused: false });
    expect(r.ok).toBe(false);
    expect(st.attempts).toHaveLength(0);
    // makeQuestion 은 correct_choice 로 정답 표시를 채운다
    expect(makeQuestion("q9", { correct_choice: 2 }).choices.map((c) => c.is_correct)).toEqual([false, true, false, false]);
  });
  it("startSession: 화면을 열 때 답이 빈, 끝내지 않은 세션을 만들고 id 를 준다. 게스트는 만들지 않는다", async () => {
    const { deps, st } = fakeDeps(user);
    const r = await startSession(deps, { subjectId: "S", title: "단원", questionIds: ["q1", "q2"], position: 0 });
    expect(r).toEqual({ ok: true, data: "ses1" });
    expect(st.sessions[0]).toMatchObject({ id: "ses1", userId: user.id, subjectId: "S", title: "단원", questionIds: ["q1", "q2"], position: 0, answers: {}, finished: false });
    // 이어서 첫 답 저장은 같은 세션을 갱신한다 (새로 만들지 않는다)
    await saveProgress(deps, { sessionId: "ses1", subjectId: "S", title: "단원", questionIds: ["q1", "q2"], position: 1, answers: { q1: { selectedOrds: [1], isCorrect: true, confused: false } }, finished: false });
    expect(st.sessions).toHaveLength(1);
    expect(st.sessions[0].position).toBe(1);
    const guest = fakeDeps(null);
    expect(await startSession(guest.deps, { subjectId: "S", title: "t", questionIds: ["q1"], position: 0 })).toEqual({ ok: true, data: null });
    expect(guest.st.sessions).toHaveLength(0);
  });
  it("startSession: 문항이 없으면 만들지 않고 err, 위치는 목록 안으로", async () => {
    const { deps, st } = fakeDeps(user);
    expect((await startSession(deps, { subjectId: "S", title: "t", questionIds: [], position: 0 })).ok).toBe(false);
    expect(st.sessions).toHaveLength(0);
    await startSession(deps, { subjectId: null, title: "t", questionIds: ["q1", "q2"], position: 9 });
    await startSession(deps, { subjectId: null, title: "t", questionIds: ["q1", "q2"], position: -3 });
    await startSession(deps, { subjectId: null, title: "t", questionIds: ["q1", "q2"], position: 0.5 });
    expect(st.sessions.map((x) => x.position)).toEqual([1, 0, 0]);
  });
  it("startSession: 문항 1000개·제목 200자를 넘으면 만들지 않는다", async () => {
    const { deps, st } = fakeDeps(user);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `q${i}`);
    expect((await startSession(deps, { subjectId: "S", title: "t", questionIds: ids(1001), position: 0 })).ok).toBe(false);
    expect((await startSession(deps, { subjectId: "S", title: "가".repeat(201), questionIds: ids(1), position: 0 })).ok).toBe(false);
    expect(st.sessions).toHaveLength(0);
    expect((await startSession(deps, { subjectId: "S", title: "가".repeat(200), questionIds: ids(1000), position: 0 })).ok).toBe(true);
  });
  it("saveProgress: 새 세션은 id 를 만들고, 있으면 갱신. L7 finished 는 목록에서 빠진다", async () => {
    const { deps, st } = fakeDeps(user);
    const r = await saveProgress(deps, { sessionId: null, subjectId: "S", title: "단원", questionIds: ["q1", "q2"], position: 0, answers: {}, finished: false });
    expect(r.ok && r.data).toBe("ses1");
    const r2 = await saveProgress(deps, { sessionId: null, subjectId: "S", title: "다른", questionIds: ["q3"], position: 0, answers: {}, finished: false });
    expect(r2.ok && r2.data).toBe("ses2");
    expect((await listUnfinishedSessions(deps, "S")).map((s) => s.id).sort()).toEqual(["ses1", "ses2"]);
    await saveProgress(deps, { sessionId: "ses1", subjectId: "S", title: "단원", questionIds: ["q1", "q2"], position: 1, answers: { q1: { selectedOrds: [1], isCorrect: true, confused: false } }, finished: true });
    expect(st.sessions.find((s) => s.id === "ses1")?.finished).toBe(true);
    expect((await listUnfinishedSessions(deps, "S")).map((s) => s.id)).toEqual(["ses2"]);
    await deleteSession(deps, "ses2");
    expect(await listUnfinishedSessions(deps, "S")).toEqual([]);
  });
  it("saveProgress: 답 문서를 정규화해 저장한다 — 정수가 아닌 고른 선지는 버리고 옛 selectedOrd 는 목록으로 (PR #155 검토 사소 5)", async () => {
    const { deps, st } = fakeDeps(user);
    const answers = { q1: { selectedOrds: [null, "x", 3, 1, 3], isCorrect: "yes", confused: 1, elapsedSec: 12 }, q2: { selectedOrd: 2, isCorrect: false, confused: true }, q3: null } as never;
    await saveProgress(deps, { sessionId: null, subjectId: "S", title: "t", questionIds: ["q1", "q2", "q3"], position: 0, answers, finished: false });
    expect(st.sessions[0].answers).toEqual({
      q1: { selectedOrds: [1, 3], isCorrect: null, confused: false, elapsedSec: 12 },
      q2: { selectedOrds: [2], isCorrect: false, confused: true, elapsedSec: null },
    });
  });
  it("다른 사용자의 세션은 갱신하지 못한다 (err)", async () => {
    const { deps } = fakeDeps(user, { sessions: [{ id: "x", userId: "someone", subjectId: "S", title: "", questionIds: [], position: 0, answers: {}, finished: false, updatedAt: "" }] });
    const r = await saveProgress(deps, { sessionId: "x", subjectId: "S", title: "", questionIds: [], position: 0, answers: {}, finished: false });
    expect(r.ok).toBe(false);
  });
  it("D-013 헷갈림 이어짐: confusedAfter + 최근 풀이 헷갈림, 끄면 다음 퀴즈부터 꺼짐, 퀴즈 밖 문항·게스트 제외", async () => {
    const stats = [stat("q1", { confusedAfter: true }), stat("q2", { confusedAfter: true }), stat("q3", { confusedAfter: true })];
    const { deps } = fakeDeps(user, { stats, questions: ["q1", "q2", "q3"].map((id) => makeQuestion(id)) });
    for (const questionId of ["q1", "q2", "q3"]) await recordAttempt(deps, { questionId, selectedOrds: [1], confused: true });
    expect((await confusedCarryIds(deps, "S", ["q1", "q2"])).sort()).toEqual(["q1", "q2"]);
    // q2 를 새 풀이에서 끈다 (setConfused) → 다음부터 이어지지 않는다
    const r = await recordAttempt(deps, { questionId: "q2", selectedOrds: [2], confused: true });
    await toggleConfused(deps, r.ok ? r.data! : "", false);
    expect(await confusedCarryIds(deps, "S", ["q1", "q2"])).toEqual(["q1"]);
    const guest = fakeDeps(null, { stats }).deps;
    expect(await confusedCarryIds(guest, "S", ["q1"])).toEqual([]);
    expect(await confusedCarryIds(deps, null, ["q1"])).toEqual([]);
  });
});
