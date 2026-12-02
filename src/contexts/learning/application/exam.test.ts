import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { examDefaults, getExamSitting, listExamSittings, saveExamAnswer, startExam, submitExam } from "./exam";

const T0 = "2026-12-02T00:00:00.000Z";
const at = (sec: number) => new Date(Date.parse(T0) + sec * 1000).toISOString();
const ids = ["q1", "q2", "q3", "q4"];
const examKey = { q1: 1, q2: 2, q3: 3, q4: 4 };

async function started(durationSec = 600) {
  const f = fakeDeps(user, { now: T0, examKey });
  const r = await startExam(f.deps, { subjectId: "S", setId: "set1", title: "모의 1", questionIds: ids, durationSec });
  if (!r.ok) throw new Error(r.error);
  return { ...f, id: r.data.sittingId };
}

describe("모의고사 use case", () => {
  it("비로그인은 전부 거부", async () => {
    const { deps } = fakeDeps(null);
    const rs = await Promise.all([
      startExam(deps, { subjectId: "S", setId: "set1", title: "t", questionIds: ids, durationSec: 600 }),
      examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 4 }),
      getExamSitting(deps, { id: "x" }),
      saveExamAnswer(deps, { sittingId: "x", questionId: "q1", selectedOrd: 1 }),
      submitExam(deps, { sittingId: "x" }),
      listExamSittings(deps, { subjectId: "S" }),
    ]);
    for (const r of rs) expect(r.ok).toBe(false);
  });

  it("startExam: 5~180분·5분 단위 밖이면 거부, 안이면 fixed + paperRef {setId}", async () => {
    const { deps, st } = fakeDeps(user, { now: T0 });
    for (const d of [0, 240, 301, 10_800 + 300]) expect((await startExam(deps, { subjectId: "S", setId: "set1", title: "t", questionIds: ids, durationSec: d })).ok).toBe(false);
    expect(st.exams).toHaveLength(0);
    const r = await startExam(deps, { subjectId: "S", setId: "set1", title: "t", questionIds: ids, durationSec: 300 });
    expect(r.ok).toBe(true);
    expect(st.exams[0]).toMatchObject({ paperKind: "fixed", paperRef: { setId: "set1" }, durationSec: 300, total: 4 });
  });

  it("examDefaults: 같은 시험지의 마지막 값 우선, 없으면 문항당 75초 5분 올림", async () => {
    const { deps, st } = fakeDeps(user, { now: T0 });
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 40 })).toEqual({ ok: true, data: { durationSec: 3000 } });
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 5 })).toEqual({ ok: true, data: { durationSec: 600 } });
    await startExam(deps, { subjectId: "S", setId: "set1", title: "t", questionIds: ids, durationSec: 1200 });
    st.now = at(60);
    await startExam(deps, { subjectId: "S", setId: "set1", title: "t", questionIds: ids, durationSec: 900 });
    await startExam(deps, { subjectId: "S", setId: "set2", title: "t", questionIds: ids, durationSec: 1800 });
    expect(await examDefaults(deps, { subjectId: "S", setId: "set1", questionCount: 40 })).toEqual({ ok: true, data: { durationSec: 900 } });
  });

  it("ME6: 마감+5초 지난 미제출은 읽을 때 timeout 확정, 문항 수만큼 attempts (안 푼 것은 오답·null)", async () => {
    const { deps, st, id } = await started(600);
    await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: 1 });
    await saveExamAnswer(deps, { sittingId: id, questionId: "q2", selectedOrd: 3, confused: true });
    await saveExamAnswer(deps, { sittingId: id, questionId: "q3", selectedOrd: null, confused: true });

    st.now = at(605); // 유예 안: 아직 확정하지 않는다
    const mid = await getExamSitting(deps, { id });
    expect(mid.ok && mid.data.sitting.submittedAt).toBe(null);
    expect(mid.ok && mid.data.remainingSec).toBe(0);
    expect(st.attempts).toHaveLength(0);

    st.now = at(606);
    const r = await getExamSitting(deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.sitting).toMatchObject({ submitReason: "timeout", submittedAt: at(600), correctCount: 1 });
    expect(r.data.serverNow).toBe(at(606));
    const rec = st.attempts.map(({ questionId, selectedOrd, isCorrect, confused, elapsedSec }) => ({ questionId, selectedOrd, isCorrect, confused, elapsedSec }));
    expect(rec).toEqual([
      { questionId: "q1", selectedOrd: 1, isCorrect: true, confused: false, elapsedSec: null },
      { questionId: "q2", selectedOrd: 3, isCorrect: false, confused: true, elapsedSec: null },
      { questionId: "q3", selectedOrd: null, isCorrect: false, confused: true, elapsedSec: null },
      { questionId: "q4", selectedOrd: null, isCorrect: false, confused: false, elapsedSec: null },
    ]);
    // 다시 읽어도 기록은 늘지 않는다
    await getExamSitting(deps, { id });
    expect(st.attempts).toHaveLength(4);
  });

  it("남은 시간은 마감 − 서버 now", async () => {
    const { deps, st, id } = await started(600);
    st.now = at(54.5);
    const r = await getExamSitting(deps, { id });
    expect(r.ok && r.data.remainingSec).toBe(546);
  });

  it("ME16: submitExam 을 두 번 불러도 attempts 는 한 번만, 두 번째는 첫 결과 그대로", async () => {
    const { deps, st, id } = await started();
    await saveExamAnswer(deps, { sittingId: id, questionId: "q4", selectedOrd: 4 });
    st.now = at(100);
    const a = await submitExam(deps, { sittingId: id });
    st.now = at(200);
    const b = await submitExam(deps, { sittingId: id });
    expect(a.ok && a.data.sitting).toMatchObject({ submitReason: "manual", submittedAt: at(100), correctCount: 1 });
    expect(b).toEqual(a);
    expect(st.attempts).toHaveLength(4);
    // 제출 뒤 답안 저장은 DB 가 거부 → err
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: 1 })).toEqual({ ok: false, error: "이미 제출한 응시입니다" });
  });

  it("기록이 실패해도 제출은 ok, 다음 읽기에서 기록된다", async () => {
    const { deps, st, id } = await started();
    const add = deps.attempts.add;
    let down = true; // 제출 때 기록 저장소가 내려가 있다
    deps.attempts.add = async (x) => {
      if (down) throw new Error("db down");
      return add(x);
    };
    const r = await submitExam(deps, { sittingId: id });
    expect(r.ok && r.data.sitting.submitReason).toBe("manual");
    expect(st.attempts).toHaveLength(0);
    down = false;
    expect((await getExamSitting(deps, { id })).ok).toBe(true);
    expect(st.attempts).toHaveLength(4);
  });

  it("DB 가 따로 확정한 응시(exam_start 경로)도 처음 읽을 때 기록하고, 두 번째 읽기는 건너뛴다", async () => {
    const { deps, st, id } = await started();
    st.now = at(50);
    await deps.exams.submit(id, "manual"); // use case 밖에서 확정
    expect(st.attempts).toHaveLength(0);
    st.now = at(60);
    await getExamSitting(deps, { id });
    expect(st.attempts).toHaveLength(4);
    await getExamSitting(deps, { id });
    expect(st.attempts).toHaveLength(4);
  });

  it("saveExamAnswer: ord 0·소수는 거부, null(선택 해제)은 허용, confused 생략 시 유지", async () => {
    const { deps, st, id } = await started();
    expect((await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: 0 })).ok).toBe(false);
    expect((await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: 1.5 })).ok).toBe(false);
    expect(st.examAnswers).toHaveLength(0);
    await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: 2, confused: true });
    expect(await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrd: null })).toEqual({ ok: true, data: undefined });
    expect(st.examAnswers[0]).toMatchObject({ selectedOrd: null, confused: true });
  });

  it("남의 응시는 읽기·제출 모두 err, 목록에도 없다", async () => {
    const { st, id } = await started();
    const other = fakeDeps({ ...user, id: "u2" }, { now: T0 });
    other.st.exams = st.exams;
    expect(await getExamSitting(other.deps, { id })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
    expect(await submitExam(other.deps, { sittingId: id })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
    expect(await listExamSittings(other.deps, { subjectId: "S" })).toEqual({ ok: true, data: [] });
    expect(st.exams[0].submittedAt).toBe(null);
  });
});
