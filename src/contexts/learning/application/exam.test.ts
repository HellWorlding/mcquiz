import { describe, expect, it } from "vitest";
import { err } from "@/shared/result";
import { fakeDeps, makeQuestion, user } from "./fakes.test-util";
import { EXAM_ALREADY_SUBMITTED, examDefaults, getExamSitting, listExamSittings, saveExamAnswer, startExam, startExamForSet, submitExam } from "./exam";

const T0 = "2026-12-02T00:00:00.000Z";
const at = (sec: number) => new Date(Date.parse(T0) + sec * 1000).toISOString();
const ids = ["q1", "q2", "q3", "q4"];
const questions = [...ids.map((id) => makeQuestion(id)), makeQuestion("q9", { set_id: "set2" })];
const sets = [{ id: "set1", title: "모의 1회" }, { id: "set2", title: "모의 2회" }, { id: "empty", title: "빈 세트" }];
const examKey = { q1: 1, q2: 2, q3: 3, q4: 4 };
const fake = (u: Parameters<typeof fakeDeps>[0] = user) => fakeDeps(u, { now: T0, examKey, questions, sets });

async function started(durationSec = 600) {
  const f = fake();
  const r = await startExam(f.deps, { subjectId: "S", setId: "set1", durationSec });
  if (!r.ok) throw new Error(r.error);
  return { ...f, id: r.data.sittingId };
}

describe("모의고사 use case", () => {
  it("비로그인은 전부 거부", async () => {
    const { deps } = fake(null);
    const rs = await Promise.all([
      startExam(deps, { subjectId: "S", setId: "set1", durationSec: 600 }),
      examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 4 }),
      getExamSitting(deps, { id: "x" }),
      saveExamAnswer(deps, { sittingId: "x", questionId: "q1", selectedOrds: [1] }),
      submitExam(deps, { sittingId: "x" }),
      listExamSittings(deps, { subjectId: "S" }),
    ]);
    for (const r of rs) expect(r.ok).toBe(false);
  });

  it("startExam: 세트 목록 조회가 던지면 '세트 없음' 이 아니라 불러오기 실패로 구분", async () => {
    const { deps } = fake(user);
    deps.catalog.listSets = async () => err("db down");
    const r = await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 600 });
    expect(r).toEqual({ ok: false, error: "세트를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요." });
  });
  it("startExam: 세트 목록 조회가 reject 해도 같은 불러오기 실패 문구", async () => {
    const { deps } = fake(user);
    deps.catalog.listSets = () => Promise.reject(new Error("net"));
    const r = await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 600 });
    expect(r).toEqual({ ok: false, error: "세트를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요." });
  });
  it("startExam: 5~180분·5분 단위 밖이면 거부", async () => {
    const { deps, st } = fake();
    for (const d of [0, 240, 301, 10_800 + 300]) expect((await startExam(deps, { subjectId: "S", setId: "set1", durationSec: d })).ok).toBe(false);
    expect(st.exams).toHaveLength(0);
  });

  it("startExam: 문항·제목은 catalog 세트에서, 없는 세트·빈 세트는 err", async () => {
    const { deps, st } = fake();
    expect(await startExam(deps, { subjectId: "S", setId: "nope", durationSec: 600 })).toEqual({ ok: false, error: "세트를 찾을 수 없습니다" });
    expect((await startExam(deps, { subjectId: "S", setId: "empty", durationSec: 600 })).ok).toBe(false);
    expect((await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 300 })).ok).toBe(true);
    expect(st.exams).toHaveLength(1);
    expect(st.exams[0]).toMatchObject({ title: "모의 1회", paperKind: "fixed", paperRef: { setId: "set1" }, questionIds: ids, durationSec: 300, total: 4 });
  });

  it("startExamForSet: 과목은 세트에서 구한다, 못 읽는 세트는 err", async () => {
    const { deps, st } = fake();
    expect(await startExamForSet(deps, { setId: "nope", durationSec: 600 })).toEqual({ ok: false, error: "세트를 찾을 수 없습니다" });
    expect(st.exams).toHaveLength(0);
    const r = await startExamForSet(deps, { setId: "set1", durationSec: 600 });
    if (!r.ok) throw new Error(r.error);
    expect(st.exams).toHaveLength(1);
    expect(st.exams[0]).toMatchObject({ id: r.data.sittingId, subjectId: "S", title: "모의 1회", paperRef: { setId: "set1" }, questionIds: ids });
    expect((await startExamForSet(fake(null).deps, { setId: "set1", durationSec: 600 })).ok).toBe(false);
  });

  it("examDefaults: 같은 시험지의 마지막 값 우선, 없으면 문항당 75초 5분 올림", async () => {
    const { deps, st } = fake();
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 40 })).toEqual({ ok: true, data: { durationSec: 3000, open: null } });
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 5 })).toEqual({ ok: true, data: { durationSec: 600, open: null } });
    const a = await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 1200 });
    await submitExam(deps, { sittingId: a.ok ? a.data.sittingId : "" });
    st.now = at(60);
    const b = await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 900 });
    await submitExam(deps, { sittingId: b.ok ? b.data.sittingId : "" });
    await startExam(deps, { subjectId: "S", setId: "set2", durationSec: 1800 });
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 40 })).toEqual({ ok: true, data: { durationSec: 900, open: null } });
  });

  it("examDefaults: 열린 응시를 알려 주고, 만료됐으면 timeout 확정 후 open null", async () => {
    const { deps, st, id } = await started(600);
    st.now = at(100);
    const r = await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 4 });
    expect(r.ok && r.data.open?.id).toBe(id);
    // 다시 시작해도 같은 응시 (이어서 응시)
    expect(await startExam(deps, { subjectId: "S", setId: "set1", durationSec: 900 })).toEqual({ ok: true, data: { sittingId: id } });
    st.now = at(606);
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 4 })).toEqual({ ok: true, data: { durationSec: 600, open: null } });
    expect(st.exams[0]).toMatchObject({ submitReason: "timeout", submittedAt: at(600) });
  });

  it("ME6: 마감+5초 지난 미제출은 읽을 때 timeout 확정", async () => {
    const { deps, st, id } = await started(600);
    await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [1] });
    await saveExamAnswer(deps, { sittingId: id, questionId: "q2", selectedOrds: [3], confused: true });

    st.now = at(605); // 유예 안: 아직 확정하지 않는다
    const mid = await getExamSitting(deps, { id });
    expect(mid.ok && mid.data.sitting.submittedAt).toBe(null);
    expect(mid.ok && mid.data.remainingSec).toBe(0);

    st.now = at(606);
    const r = await getExamSitting(deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.sitting).toMatchObject({ submitReason: "timeout", submittedAt: at(600), correctCount: 1 });
    expect(r.data.serverNow).toBe(at(606));
    expect(r.data.answers.map((a) => `${a.questionId}:${a.isCorrect}`)).toEqual(["q1:true", "q2:false"]);
  });

  it("남은 시간은 마감 − 서버 now", async () => {
    const { deps, st, id } = await started(600);
    st.now = at(54.5);
    const r = await getExamSitting(deps, { id });
    expect(r.ok && r.data.remainingSec).toBe(546);
  });

  it("ME5: submitExam 두 번째 호출은 첫 결과 그대로(alreadySubmitted 로 구분), 제출 뒤 답안 저장은 EXAM_ALREADY_SUBMITTED", async () => {
    const { deps, st, id } = await started();
    await saveExamAnswer(deps, { sittingId: id, questionId: "q4", selectedOrds: [4] });
    st.now = at(100);
    const a = await submitExam(deps, { sittingId: id });
    st.now = at(200);
    const b = await submitExam(deps, { sittingId: id });
    expect(a.ok && a.data.sitting).toMatchObject({ submitReason: "manual", submittedAt: at(100), correctCount: 1 });
    expect(a.ok && a.data.alreadySubmitted).toBe(false);
    expect(b).toEqual(a.ok ? { ok: true, data: { ...a.data, alreadySubmitted: true } } : a);
    expect(st.exams[0]).toMatchObject({ submittedAt: at(100), correctCount: 1 }); // 다시 채점하지 않는다
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [1] })).toEqual({ ok: false, error: EXAM_ALREADY_SUBMITTED });
  });

  it("다른 탭이 시간 초과로 확정한 응시를 제출하면 그 결과를 alreadySubmitted 로 돌려준다", async () => {
    const { deps, st, id } = await started(300);
    st.now = at(400); // 마감 + 유예 지남
    await listExamSittings(deps, { subjectId: "S" }); // 다른 화면이 읽으며 timeout 확정
    const r = await submitExam(deps, { sittingId: id });
    expect(r.ok && r.data).toMatchObject({ alreadySubmitted: true, sitting: { submitReason: "timeout" } });
  });

  it("saveExamAnswer: 제출과 무관한 DB 오류는 문장 그대로", async () => {
    const { deps, id } = await started();
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q9", selectedOrds: [1] })).toEqual({ ok: false, error: "시험지에 없는 문항입니다" });
  });

  it("listExamSittings: 만료된 미제출 행은 timeout 확정해 돌려준다", async () => {
    const { deps, st, id } = await started(600);
    st.now = at(700);
    const r = await listExamSittings(deps, { subjectId: "S" });
    expect(r.ok && r.data.map((s) => [s.id, s.submitReason])).toEqual([[id, "timeout"]]);
    expect(st.exams[0].submittedAt).toBe(at(600));
  });

  it("saveExamAnswer: ord 0·소수·11·목록 아님은 거부, 그 문항에 없는 선지(6)는 DB 가 거부, 빈 목록(선택 해제)은 허용, confused 생략 시 유지", async () => {
    const { deps, st, id } = await started();
    for (const selectedOrds of [[0], [1.5], [11], [2, 11], null, 3]) {
      expect((await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: selectedOrds as never })).ok).toBe(false);
    }
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [6] })).toEqual({ ok: false, error: "이 문항에 없는 선지입니다" });
    expect(st.examAnswers).toHaveLength(0);
    // 여러 개는 중복 없이 오름차순으로 저장한다(고를 수 있는 개수는 서버가 막지 않는다)
    expect((await saveExamAnswer(deps, { sittingId: id, questionId: "q2", selectedOrds: [4, 2, 4, 1] })).ok).toBe(true);
    expect(st.examAnswers[0]).toMatchObject({ questionId: "q2", selectedOrds: [1, 2, 4] });
    await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [2], confused: true });
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [] })).toEqual({ ok: true, data: undefined });
    expect(st.examAnswers[1]).toMatchObject({ questionId: "q1", selectedOrds: [], confused: true });
  });

  it("남의 응시는 읽기·제출 모두 err, 목록에도 없다", async () => {
    const { st, id } = await started();
    const other = fake({ ...user, id: "u2" });
    other.st.exams = st.exams;
    expect(await getExamSitting(other.deps, { id })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
    expect(await submitExam(other.deps, { sittingId: id })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
    expect(await listExamSittings(other.deps, { subjectId: "S" })).toEqual({ ok: true, data: [] });
    expect(st.exams[0].submittedAt).toBe(null);
  });

  it("uuid 형식 오류는 '응시를 찾을 수 없습니다'", async () => {
    const { deps } = fake();
    deps.exams.get = () => Promise.reject(new Error('invalid input syntax for type uuid: "x"'));
    expect(await getExamSitting(deps, { id: "x" })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
  });
});
