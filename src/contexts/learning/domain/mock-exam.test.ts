import { describe, expect, it } from "vitest";
import {
  deadlineOf,
  defaultDurationSec,
  EXAM_GRACE_SEC,
  examQuestionView,
  grade,
  gradeStored,
  isExpired,
  isValidDurationSec,
  omrScrollStart,
  remainingSec,
  resultGroups,
  unansweredNumbers,
  type ExamAnswer,
  type ExamQuestionRef,
} from "./mock-exam";

const timing = { startedAt: "2026-12-02T00:00:00.000Z", durationSec: 3000 };
/** 한 개(옛 단일 정답·단일 선택)는 숫자, 여럿은 목록, 안 고름은 null 로 적는다 */
const ords = (o: number | readonly number[] | null): number[] => (o === null ? [] : typeof o === "number" ? [o] : [...o]);
const q = (id: string, correct: number | number[], points: number | null = null): ExamQuestionRef => ({ id, correctOrds: ords(correct), points });
const ans = (questionId: string, selected: number | number[] | null, confused = false): ExamAnswer => ({ questionId, selectedOrds: ords(selected), confused });

describe("마감·남은 시간", () => {
  it("마감 = 시작 + 시험 시간", () => {
    expect(deadlineOf(timing)).toBe("2026-12-02T00:50:00.000Z");
  });
  it("잘못된 시작 시각이면 마감 null, 남은 0, 만료", () => {
    const bad = { startedAt: "nope", durationSec: 60 };
    expect(deadlineOf(bad)).toBeNull();
    expect(remainingSec(bad, new Date())).toBe(0);
    expect(isExpired(bad, new Date())).toBe(true);
  });
  it("남은 초는 올림 정수, Date 와 ISO 문자열 둘 다 받는다", () => {
    expect(remainingSec(timing, "2026-12-02T00:00:00.000Z")).toBe(3000);
    expect(remainingSec(timing, new Date("2026-12-02T00:49:59.200Z"))).toBe(1);
    expect(remainingSec(timing, "2026-12-02T00:10:00.000Z")).toBe(2400);
  });
  it("마감 정각·이후는 0 (음수 없음)", () => {
    expect(remainingSec(timing, "2026-12-02T00:50:00.000Z")).toBe(0);
    expect(remainingSec(timing, "2026-12-02T03:00:00.000Z")).toBe(0);
  });
  it("만료(유예 0): 마감 정각은 아직 아님, 1ms 뒤 만료", () => {
    expect(isExpired(timing, "2026-12-02T00:49:59.999Z", 0)).toBe(false);
    expect(isExpired(timing, "2026-12-02T00:50:00.000Z", 0)).toBe(false);
    expect(isExpired(timing, "2026-12-02T00:50:00.001Z", 0)).toBe(true);
  });
  it("기본 유예는 EXAM_GRACE_SEC(5초)", () => {
    expect(EXAM_GRACE_SEC).toBe(5);
    expect(isExpired(timing, "2026-12-02T00:50:05.000Z")).toBe(false);
    expect(isExpired(timing, "2026-12-02T00:50:05.001Z")).toBe(true);
  });
  it("유예 음수·NaN 은 0 으로 본다", () => {
    expect(isExpired(timing, "2026-12-02T00:50:00.001Z", -10)).toBe(true);
    expect(isExpired(timing, "2026-12-02T00:50:00.001Z", NaN)).toBe(true);
    expect(isExpired(timing, "2026-12-02T00:50:00.000Z", -10)).toBe(false);
  });
  it.each([1e13, 0, -60, NaN])("시험 시간 %s 초는 마감 없음이 아니라 닫힌 쪽 (null · 0 · 만료)", (durationSec) => {
    const t = { startedAt: timing.startedAt, durationSec };
    expect(deadlineOf(t)).toBeNull();
    expect(remainingSec(t, timing.startedAt)).toBe(0);
    expect(isExpired(t, timing.startedAt)).toBe(true);
  });
  it("남은 초 > 0 이면 (유예 0 으로도) 만료가 아니다 — 마감 ±2초를 ms 단위로", () => {
    const end = Date.parse("2026-12-02T00:50:00.000Z");
    for (let ms = end - 2000; ms <= end + 2000; ms++) {
      const now = new Date(ms);
      if (remainingSec(timing, now) > 0) expect(isExpired(timing, now, 0)).toBe(false);
      if (isExpired(timing, now, 0)) expect(remainingSec(timing, now)).toBe(0);
    }
  });
  it("유예 초만큼 만료가 늦춰진다", () => {
    expect(isExpired(timing, "2026-12-02T00:50:05.000Z", 5)).toBe(false);
    expect(isExpired(timing, "2026-12-02T00:50:05.001Z", 5)).toBe(true);
  });
});

describe("기본 시험 시간 (문항당 75초, 5분 단위 올림, 5~180분)", () => {
  it.each([
    [0, 300],
    [1, 300],
    [4, 300],
    [5, 600],
    [25, 2100],
    [40, 3000],
    [144, 10800],
    [145, 10800],
    [1000, 10800],
    [Infinity, 10800],
    [NaN, 300],
  ])("%i문항 → %i초", (n, sec) => {
    expect(defaultDurationSec(n)).toBe(sec);
  });
  it("기본 시간은 언제나 유효한 시험 시간", () => {
    for (const n of [0, 1, 7, 25, 40, 99, 144, 145]) expect(isValidDurationSec(defaultDurationSec(n))).toBe(true);
  });
  it("유효한 시험 시간: 5~180분, 5분 배수", () => {
    expect(isValidDurationSec(300)).toBe(true);
    expect(isValidDurationSec(10800)).toBe(true);
    expect(isValidDurationSec(0)).toBe(false);
    expect(isValidDurationSec(240)).toBe(false);
    expect(isValidDurationSec(10900)).toBe(false);
    expect(isValidDurationSec(11100)).toBe(false);
    expect(isValidDurationSec(1875)).toBe(false);
    expect(isValidDurationSec(300.5)).toBe(false);
  });
});

describe("ME9 안 푼 번호", () => {
  const ids = ["a", "b", "c", "d", "e"];
  it("답안이 없거나 선택이 null 인 문항의 시험지 번호(1부터) 오름차순", () => {
    expect(unansweredNumbers(ids, [ans("e", null, true), ans("a", 2), ans("c", 1)])).toEqual([2, 4, 5]);
  });
  it("다 풀었으면 빈 목록", () => {
    expect(unansweredNumbers(ids, ids.map((id) => ans(id, 1)))).toEqual([]);
  });
  it("답안이 없으면 전부, 시험지에 없는 답안은 무시", () => {
    expect(unansweredNumbers(["a", "b"], [ans("x", 1)])).toEqual([1, 2]);
  });
  it("같은 문항 답안이 여럿이면 마지막 것", () => {
    expect(unansweredNumbers(["a"], [ans("a", 1), ans("a", null)])).toEqual([1]);
  });
  it("ord 가 1 이상 정수가 아니면 안 푼 것 (0·NaN·1.5·-1)", () => {
    expect(unansweredNumbers(["a", "b", "c", "d", "e"], [ans("a", 0), ans("b", NaN), ans("c", 1.5), ans("d", -1), ans("e", 3)])).toEqual([1, 2, 3, 4]);
  });
});

describe("채점", () => {
  const qs = [q("a", 1), q("b", 2), q("c", 3), q("d", 4)];
  it("문항별 상태와 ME14 요약 (맞음 + 틀림 + 안 푼 = 전체)", () => {
    const g = grade(qs, [ans("a", 1), ans("b", 1, true), ans("c", null, true), ans("zz", 1)]);
    expect(g.perQuestion).toEqual([
      { questionId: "a", selectedOrds: [1], correctOrds: [1], status: "correct", confused: false },
      { questionId: "b", selectedOrds: [1], correctOrds: [2], status: "wrong", confused: true },
      { questionId: "c", selectedOrds: [], correctOrds: [3], status: "unanswered", confused: true },
      { questionId: "d", selectedOrds: [], correctOrds: [4], status: "unanswered", confused: false },
    ]);
    expect(g.summary).toEqual({ total: 4, correct: 1, wrong: 1, unanswered: 2 });
    const s = g.summary;
    expect(s.correct + s.wrong + s.unanswered).toBe(s.total);
  });
  it("안 푼 문항은 점수상 오답 (ratio)", () => {
    expect(grade(qs, [ans("a", 1)]).score).toEqual({ kind: "ratio", correct: 1, total: 4, percent: 25 });
  });
  it.each([
    [57, 200, 29],
    [199, 200, 99],
    [7, 40, 18],
    [200, 200, 100],
  ])("백분율 %i/%i → %i (만점이 아니면 99 상한)", (c, t, pct) => {
    const qs2 = Array.from({ length: t }, (_, i) => q(`q${i}`, 1));
    const as2 = qs2.slice(0, c).map((x) => ans(x.id, 1));
    expect(grade(qs2, as2).score).toEqual({ kind: "ratio", correct: c, total: t, percent: pct });
  });
  it("ord 가 1 이상 정수가 아니면 unanswered, selectedOrds 는 빈 목록", () => {
    const g = grade([q("a", 1), q("b", 1), q("c", 1), q("d", 1)], [ans("a", 0), ans("b", NaN), ans("c", 1.5), ans("d", -1)]);
    expect(g.perQuestion.map((x) => [x.status, x.selectedOrds])).toEqual(Array(4).fill(["unanswered", []]));
    expect(g.summary.unanswered).toBe(4);
  });
  it("같은 문항 답안이 여럿이면 마지막 것으로 채점", () => {
    expect(grade([q("a", 2)], [ans("a", 2), ans("a", 1, true)]).perQuestion[0]).toMatchObject({ selectedOrds: [1], status: "wrong", confused: true });
    expect(grade([q("a", 2)], [ans("a", 1), ans("a", 2)]).perQuestion[0].status).toBe("correct");
  });
  it("ME14 속성: 무작위 시험지·답안 200회에서 맞음 + 틀림 + 안 푼 = 전체", () => {
    let seed = 20261202;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 16) % n;
    };
    for (let run = 0; run < 200; run++) {
      const n = 1 + rnd(12);
      const qs2 = Array.from({ length: n }, (_, i) => q(`q${i}`, 1 + rnd(5), rnd(3) === 0 ? null : 1 + rnd(4)));
      const as2: ExamAnswer[] = [];
      for (let k = rnd(n + 4); k > 0; k--) as2.push(ans(rnd(5) === 0 ? "x" : `q${rnd(n)}`, rnd(4) === 0 ? null : rnd(7), rnd(2) === 0));
      const g = grade(qs2, as2);
      const s = g.summary;
      expect(s.total).toBe(n);
      expect(s.correct + s.wrong + s.unanswered).toBe(s.total);
      expect(g.perQuestion.length).toBe(n);
      if (g.score.kind === "ratio") expect(g.score.total).toBe(n);
      else expect(qs2.every((x) => x.points !== null)).toBe(true);
    }
  });
  it("백분율은 정수 반올림", () => {
    const three = [q("a", 1), q("b", 1), q("c", 1)];
    expect(grade(three, [ans("a", 1), ans("b", 1)]).score).toEqual({ kind: "ratio", correct: 2, total: 3, percent: 67 });
    expect(grade(three, [ans("a", 1)]).score).toEqual({ kind: "ratio", correct: 1, total: 3, percent: 33 });
  });
  it("빈 시험지는 ratio 0/0 · 0%", () => {
    const g = grade([], [ans("a", 1)]);
    expect(g.summary).toEqual({ total: 0, correct: 0, wrong: 0, unanswered: 0 });
    expect(g.score).toEqual({ kind: "ratio", correct: 0, total: 0, percent: 0 });
  });
  it("모든 문항에 배점이 있으면 배점 합", () => {
    const pts = [q("a", 1, 2), q("b", 2, 3), q("c", 3, 2.5)];
    expect(grade(pts, [ans("a", 1), ans("b", 1), ans("c", 3)]).score).toEqual({ kind: "points", earned: 4.5, max: 7.5 });
  });
  it("배점 점수에서 안 푼 문항은 0점", () => {
    const pts = [q("a", 1, 3), q("b", 2, 4)];
    expect(grade(pts, [ans("a", 1), ans("b", null)]).score).toEqual({ kind: "points", earned: 3, max: 7 });
    expect(grade(pts, []).score).toEqual({ kind: "points", earned: 0, max: 7 });
  });
  it("배점이 하나라도 null 이면 ratio", () => {
    const pts = [q("a", 1, 2), q("b", 2, null), q("c", 3, 2)];
    expect(grade(pts, [ans("a", 1)]).score).toEqual({ kind: "ratio", correct: 1, total: 3, percent: 33 });
  });
  it("배점이 0 이하인 문항이 있으면 ratio", () => {
    expect(grade([q("a", 1, 2), q("b", 1, 0)], [ans("a", 1)]).score.kind).toBe("ratio");
  });
  it("복수 정답(MA12·MA15): 집합이 같을 때만 맞음 — 일부만·더 많이 고르면 틀림, 순서·중복 무관, 안 고르면 안 품", () => {
    const multi = [q("a", [1, 3]), q("b", [1, 3]), q("c", [1, 3]), q("d", [1, 3]), q("e", [2, 4, 5]), q("f", [1, 3])];
    const g = grade(multi, [ans("a", [3, 1, 3]), ans("b", [1]), ans("c", [1, 2, 3]), ans("d", [2, 4]), ans("e", [5, 4, 2]), ans("f", [], true)]);
    expect(g.perQuestion.map((x) => [x.questionId, x.status, x.selectedOrds])).toEqual([
      ["a", "correct", [1, 3]],
      ["b", "wrong", [1]],
      ["c", "wrong", [1, 2, 3]],
      ["d", "wrong", [2, 4]],
      ["e", "correct", [2, 4, 5]],
      ["f", "unanswered", []],
    ]);
    expect(g.summary).toEqual({ total: 6, correct: 2, wrong: 3, unanswered: 1 });
  });
  it("정답 미지정 문항은 골라도 틀림 (DB 채점과 같다), 6~10번 선지도 고른 것으로 본다", () => {
    expect(grade([q("a", []), q("b", [7, 10])], [ans("a", 1), ans("b", [10, 7])]).perQuestion.map((x) => x.status)).toEqual(["wrong", "correct"]);
  });
});

describe("결과 묶음", () => {
  const per = grade(
    [q("a", 1), q("b", 1), q("c", 1), q("d", 1), q("e", 1), q("f", 1)],
    [ans("a", 1), ans("b", 2), ans("c", 1, true), ans("d", 1), ans("f", 1)],
  ).perQuestion;
  it("review = 틀림 ∪ 안 푼 ∪ 헷갈림 ∪ 저장함, rest = 나머지 맞은 문항, 둘 다 시험지 순서", () => {
    const { review, rest } = resultGroups(per, new Set(["d", "zz"]));
    expect(review.map((g) => g.questionId)).toEqual(["b", "c", "d", "e"]);
    expect(rest.map((g) => g.questionId)).toEqual(["a", "f"]);
  });
  it("두 묶음 합 = 전체, 겹침 없음", () => {
    const { review, rest } = resultGroups(per, new Set(["a", "b"]));
    const ids = [...review, ...rest].map((g) => g.questionId);
    expect(ids.length).toBe(per.length);
    expect(new Set(ids).size).toBe(per.length);
    expect(rest.every((g) => g.status === "correct" && !g.confused)).toBe(true);
  });
  it("안 푼+저장함, 틀림+헷갈림 문항은 review 에 한 번만", () => {
    const g = grade([q("a", 1), q("b", 1), q("c", 1)], [ans("b", 2, true), ans("c", 1)]).perQuestion;
    const { review, rest } = resultGroups(g, new Set(["a"]));
    expect(review.map((x) => x.questionId)).toEqual(["a", "b"]);
    expect(rest.map((x) => x.questionId)).toEqual(["c"]);
  });
  it("저장함이 비고 다 맞으면 review 는 비어 있다", () => {
    const all = grade([q("a", 1), q("b", 2)], [ans("a", 1), ans("b", 2)]).perQuestion;
    expect(resultGroups(all, new Set())).toEqual({ review: [], rest: all });
  });
});

describe("OMR 스크롤", () => {
  it("처음은 0", () => {
    expect(omrScrollStart(0, 40)).toBe(0);
    expect(omrScrollStart(4, 40)).toBe(0);
  });
  it("중간: 현재 묶음이 20행 가운데 (22 → 묶음 20~24 → 12)", () => {
    expect(omrScrollStart(22, 40)).toBe(12);
    expect(omrScrollStart(20, 40)).toBe(12);
    expect(omrScrollStart(24, 40)).toBe(12);
    expect(omrScrollStart(10, 40)).toBe(2);
  });
  it("끝은 total − 20 에서 멈춘다", () => {
    expect(omrScrollStart(39, 40)).toBe(20);
    expect(omrScrollStart(30, 40)).toBe(20);
  });
  it("total ≤ 20 이면 0", () => {
    expect(omrScrollStart(15, 20)).toBe(0);
    expect(omrScrollStart(9, 12)).toBe(0);
    expect(omrScrollStart(0, 0)).toBe(0);
  });
  it("범위를 벗어난 현재 번호는 잘라서 쓴다", () => {
    expect(omrScrollStart(-3, 40)).toBe(0);
    expect(omrScrollStart(99, 40)).toBe(20);
  });
  it("묶음이 보이는 행보다 커도 현재 문항은 보인다", () => {
    const s = omrScrollStart(5, 40, 3, 5);
    expect(5).toBeGreaterThanOrEqual(s);
    expect(5).toBeLessThan(s + 3);
    for (let cur = 0; cur < 40; cur++) {
      const s12 = omrScrollStart(cur, 40, 12);
      expect(s12).toBeGreaterThanOrEqual(0);
      expect(s12).toBeLessThanOrEqual(28);
      expect(cur).toBeGreaterThanOrEqual(s12);
      expect(cur).toBeLessThan(s12 + 12);
    }
  });
  it("현재 문항은 언제나 보이는 범위 안", () => {
    for (const total of [21, 25, 40, 77]) {
      for (let cur = 0; cur < total; cur++) {
        const s = omrScrollStart(cur, total);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(total - 20);
        expect(cur).toBeGreaterThanOrEqual(s);
        expect(cur).toBeLessThan(s + 20);
      }
    }
  });
});

describe("examQuestionView (ME1)", () => {
  it("id·본문·형식·선지(ord·text)만 남긴다", () => {
    const v = examQuestionView({
      id: "q1", subject_id: "S", unit_id: "u", set_id: "s", ord: 1, prompt: "P", correct_choice: 2, explanation: "E", hint: "H",
      topic: "T", difficulty: "hard", trap_types: ["x"], tags: ["t"], points: 3, needs_review: false, source_quote: "Q", source_page: 4, source_url: "U",
      format: "plain", choices: [{ ord: 1, text: "가", explanation: "CE" }],
    });
    expect(v).toEqual({ id: "q1", prompt: "P", format: "plain", choices: [{ ord: 1, text: "가" }], answerCount: 1 });
    expect(Object.keys(v).sort()).toEqual(["answerCount", "choices", "format", "id", "prompt"]);
    expect(Object.keys(v.choices[0]).sort()).toEqual(["ord", "text"]);
  });
  it("정답 수만 싣고 어느 선지가 정답인지는 싣지 않는다 (Q-26 A, MA17)", () => {
    const base = { id: "q", subject_id: "S", unit_id: null, set_id: null, ord: 1, prompt: "P", explanation: null, hint: null, topic: null, difficulty: null, trap_types: [], tags: [], points: null, needs_review: false, source_quote: null, source_page: null, source_url: null, format: "markdown" as const };
    const ch = (ord: number, is_correct?: boolean) => ({ ord, text: `t${ord}`, explanation: null, ...(is_correct === undefined ? {} : { is_correct }) });
    const multi = examQuestionView({ ...base, correct_choice: null, choices: [ch(1, true), ch(2, false), ch(3, true), ch(4, true), ch(5, false), ch(6, false)] });
    expect(multi.answerCount).toBe(3);
    expect(JSON.stringify(multi)).not.toMatch(/is_correct|correct_choice|isCorrect/);
    expect(examQuestionView({ ...base, correct_choice: null, choices: [ch(1, false), ch(2, false)] }).answerCount).toBe(0);
    expect(examQuestionView({ ...base, correct_choice: 2, choices: [ch(1, false), ch(2, true)] }).answerCount).toBe(1);
  });
});

describe("gradeStored (DB 가 채운 isCorrect 로 채점)", () => {
  const st = (questionId: string, selected: number | number[] | null, isCorrect: boolean | null, confused = false) => ({ questionId, selectedOrds: ords(selected), isCorrect, confused });

  it("상태: 행 없음·선지 null → 안 품, isCorrect true → 맞음, false·null → 틀림", () => {
    const g = gradeStored(
      ["a", "b", "c", "d", "e"].map((id) => ({ id, points: null })),
      [st("a", 2, true), st("b", 1, false, true), st("c", 3, null), st("d", null, null, true)],
    );
    expect(g.perQuestion.map((p) => [p.questionId, p.status, p.selectedOrds, p.confused, p.correctOrds])).toEqual([
      ["a", "correct", [2], false, null],
      ["b", "wrong", [1], true, null],
      ["c", "wrong", [3], false, null],
      ["d", "unanswered", [], true, null],
      ["e", "unanswered", [], false, null],
    ]);
    expect(g.summary).toEqual({ total: 5, correct: 1, wrong: 2, unanswered: 2 });
  });

  it("점수: 배점 전부면 points, 하나라도 없으면 ratio", () => {
    const answers = [st("a", 1, true), st("b", 1, false)];
    expect(gradeStored([{ id: "a", points: 2 }, { id: "b", points: 3 }], answers).score).toEqual({ kind: "points", earned: 2, max: 5 });
    expect(gradeStored([{ id: "a", points: 2 }, { id: "b", points: null }, { id: "c", points: 1 }], answers).score).toEqual({ kind: "ratio", correct: 1, total: 3, percent: 33 });
  });

  it("isCorrect 가 정답과 일치하면 grade() 와 요약·점수·상태가 같다", () => {
    const qs = [q("a", 1, 2), q("b", 2, 3), q("c", 3, 1), q("d", 4, 4)];
    const as = [ans("a", 1), ans("b", 1, true), ans("d", 4, true)];
    const ref = grade(qs, as);
    const stored = gradeStored(qs.map(({ id, points }) => ({ id, points })), as.map((a) => ({ ...a, isCorrect: a.selectedOrds[0] === qs.find((x) => x.id === a.questionId)?.correctOrds[0] })));
    expect(stored.summary).toEqual(ref.summary);
    expect(stored.score).toEqual(ref.score);
    const view = (g: typeof ref) => g.perQuestion.map((p) => [p.questionId, p.status, p.selectedOrds, p.confused]);
    expect(view(stored)).toEqual(view(ref));
  });
});
