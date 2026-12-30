import { describe, expect, it } from "vitest";
import type { LessonMeta, Track } from "./lesson";
import { nextLessonOf, buildRoadmap, pickRoadmapTrack, roadmapTrackOptions, roadmapLayout, titleLines, ROADMAP_TURN, ROADMAP_WIDTH, type RoadmapCell } from "./roadmap";

const lesson = (id: string, unitId: string, over: Partial<LessonMeta> = {}): LessonMeta => ({
  id, subjectId: "s", unitId, trackId: null, title: id, status: "published", version: 1, updatedAt: "2026-01-01", ...over,
});
const unit = (id: string, sort: number, parentId: string | null = null) => ({ id, parentId, no: null, title: `단원 ${id}`, sort });

const cells = (n: number, over: Partial<RoadmapCell> = {}): RoadmapCell[] => Array.from({ length: n }, () => ({ title: "짧은 제목", label: null, ...over }));

describe("roadmapLayout", () => {
  it("레슨이 없으면 빈 길", () => {
    expect(roadmapLayout([])).toMatchObject({ height: 0, nodes: [], pathD: "" });
  });
  it.each([
    [1, 1],
    [3, 1],
    [5, 2],
    [12, 4],
    [60, 20],
  ])("레슨 %i 개: %i 줄, 한 줄 3칸, 늘 왼쪽 → 오른쪽, 폭 안", (n, rows) => {
    const l = roadmapLayout(cells(n));
    expect(l.nodes).toHaveLength(n);
    expect(l.rows).toBe(rows);
    expect(new Set(l.nodes.map((p) => p.row)).size).toBe(rows);
    l.nodes.forEach((p, i) => {
      expect(p.row).toBe(Math.floor(i / 3));
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(ROADMAP_WIDTH);
      expect(p.y).toBeLessThan(l.height);
      if (i > 0 && p.row === l.nodes[i - 1].row) {
        expect(p.y).toBe(l.nodes[i - 1].y);
        expect(p.x - l.nodes[i - 1].x).toBe(130); // 줄 안은 왼쪽 → 오른쪽
      }
      if (i > 0 && p.row !== l.nodes[i - 1].row) {
        expect(p.y - l.nodes[i - 1].y).toBe(130); // 짧은 제목·이름표 없는 줄의 간격
        expect(p.x).toBe(l.nodes[0].x); // 다음 줄도 왼쪽 첫 칸부터
      }
    });
    // 줄 끝 꼭짓점·중간 꼭짓점이 같은 3자리를 쓴다
    expect(new Set(l.nodes.map((p) => p.x)).size).toBe(Math.min(n, 3));
  });
  it("길이 끊기지 않는다: 첫 M 하나, 줄 안은 직선, 줄 사이는 꺾임·되돌아가는 길·꺾임, 모든 칸을 순서대로 지난다", () => {
    const l = roadmapLayout(cells(12));
    const segs = (l.pathD.match(/[MLA][^MLA]*/g) ?? []).map((s) => ({ cmd: s[0], nums: s.slice(1).trim().split(/\s+/).map(Number) }));
    expect(segs.map((s) => s.cmd).join("")).toBe("MLL" + "ALALL".repeat(3));
    const ends = segs.map((s) => s.nums.slice(-2).join(","));
    let at = -1;
    for (const p of l.nodes) {
      const next = ends.indexOf(`${p.x},${p.y}`, at + 1);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
    expect(Math.min(...l.nodes.map((p) => p.x)) - ROADMAP_TURN).toBeGreaterThan(7); // 굵은 길(14)의 절반까지 안 잘림
    expect(Math.max(...l.nodes.map((p) => p.x)) + ROADMAP_TURN).toBeLessThan(ROADMAP_WIDTH - 7);
  });
  it("줄 간격은 3줄 제목이 있는 줄 아래와 단원 이름이 있는 줄 위에서만 넓어진다", () => {
    const gap = (c: RoadmapCell[]) => roadmapLayout(c).nodes[3].y - roadmapLayout(c).nodes[0].y;
    const plain = gap(cells(4));
    expect(gap([...cells(3), { title: "짧은 제목", label: "단원" }])).toBe(plain + 20);
    expect(gap([{ title: "클래스 로딩·링킹·초기화 순서와 위임 모델", label: null }, ...cells(3)])).toBe(plain + 18);
    expect(gap([{ title: "짧은 제목", label: "단원" }, ...cells(3)])).toBe(plain); // 자기 줄 위 이름표는 아래 간격과 무관
  });
  it("meta 줄(키워드 요약 목차의 수)은 제목 한 줄만큼 자리를 더 쓰고, meta 없는 지도는 그대로", () => {
    const gap = (c: RoadmapCell[]) => roadmapLayout(c).nodes[3].y - roadmapLayout(c).nodes[0].y;
    const plain = gap(cells(4));
    expect(gap(cells(4, { meta: false }))).toBe(plain);
    expect(roadmapLayout(cells(4, { meta: false }))).toEqual(roadmapLayout(cells(4)));
    expect(gap(cells(4, { meta: true }))).toBe(plain); // 한 줄 제목 + meta = 두 줄 자리 안
    const long = "클래스 로딩·링킹·초기화 순서와 위임 모델"; // 3줄 제목
    expect(gap([{ title: long, label: null, meta: true }, ...cells(3)])).toBe(plain + 36);
    // 마지막 줄이 3줄 제목 + meta 면 아래를 한 줄 늘린다
    expect(roadmapLayout([{ title: long, label: null, meta: true }]).height - roadmapLayout([{ title: long, label: null }]).height).toBe(18);
  });
  it.each([
    ["런타임 영역", false, 1],
    ["컴파일러와 인터프리터", false, 2],
    ["Java 컴파일 과정", true, 2],
    ["클래스 로딩·링킹·초기화 순서와 위임 모델", false, 3],
    ["아주 긴 제목이 끝없이 이어져도 세 줄을 넘지 않게 자리를 잡는다 정말로 그렇다", false, 3],
  ])("제목 줄 수 어림: %s (초안 %s) → %i", (title, draft, n) => expect(titleLines(title, draft)).toBe(n));
});

describe("buildRoadmap", () => {
  const units = [unit("a", 1), unit("b", 2), unit("a1", 1, "a")];
  it("단원 트리 순서로 놓고 새 단원 첫 칸을 표시한다", () => {
    const r = buildRoadmap([lesson("l3", "b"), lesson("l2", "a1"), lesson("l1", "a")], units);
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["l1", "l2", "l3"]);
    expect(r.stops.map((s) => s.firstOfUnit)).toEqual([true, false, true]); // 소단원 a1 은 상위 단원 a 묶음
    const same = buildRoadmap([lesson("x", "a"), lesson("y", "a")], units);
    expect(same.stops.map((s) => s.firstOfUnit)).toEqual([true, false]);
    expect(r.stops[0].unitTitle).toBe("단원 a");
  });
  it("단원 > 개념 여러 개: 상위 단원 이름을 첫 개념 위에 한 번만", () => {
    const nested = [unit("p", 1), unit("p1", 1, "p"), unit("p2", 2, "p"), unit("q", 2), unit("q1", 1, "q")];
    const r = buildRoadmap([lesson("x1", "p1"), lesson("x2", "p2"), lesson("y1", "q1")], nested);
    expect(r.stops.map((s) => (s.firstOfUnit ? s.unitTitle : null))).toEqual(["단원 p", null, "단원 q"]);
  });
  it.each([
    ["3강 - 교육 과정", "교육과정", null],
    ["04 클래스 파일", "클래스 파일", null],
    ["04 클래스 파일", "바이트코드", "04 클래스 파일"],
    ["2진수", "16진수", "2진수"],
    ["10 진법", "16 진법", "10 진법"],
    ["3D 그래픽", "그래픽", "3D 그래픽"],
    ["1강", "2강", "1강"],
    ["04 클래스 파일", "4. 클래스 파일", null],
  ])("단원 %s · 제목 %s → 위 이름표 %s", (unitTitle, title, shown) => {
    const r = buildRoadmap([lesson("l", "u", { title })], [{ ...unit("u", 1), title: unitTitle }]);
    expect(r.stops[0].unitTitle).toBe(shown);
  });
  it("모르는 단원은 뒤", () => {
    const r = buildRoadmap([lesson("z", "zz"), lesson("l1", "a")], units);
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["l1", "z"]);
    expect(r.stops[1].unitTitle).toBeNull();
  });
  it("기본 트랙이 있으면 그것만, 없으면 첫 트랙만", () => {
    const tracks: Track[] = [
      { id: "t2", subjectId: "s", name: "중급", level: 2, sort: 2 },
      { id: "t1", subjectId: "s", name: "초급", level: 1, sort: 1 },
    ];
    const withDefault = buildRoadmap([lesson("d", "a"), lesson("p", "a", { trackId: "t1" })], units, tracks);
    expect(withDefault.stops.map((s) => s.lesson.id)).toEqual(["d"]);
    const noDefault = buildRoadmap([lesson("m", "a", { trackId: "t2" }), lesson("p", "a", { trackId: "t1" })], units, tracks);
    expect(noDefault.trackId).toBe("t1");
    expect(noDefault.stops.map((s) => s.lesson.id)).toEqual(["p"]);
  });
  it("레슨이 없으면 빈 지도", () => {
    expect(buildRoadmap([], units).stops).toEqual([]);
  });
});

describe("트랙 고르기", () => {
  const units = [unit("a", 1), unit("b", 2)];
  const tracks: Track[] = [
    { id: "t2", subjectId: "s", name: "중급", level: 2, sort: 2 },
    { id: "t1", subjectId: "s", name: "초급", level: 1, sort: 1 },
    { id: "t3", subjectId: "s", name: "심화", level: 3, sort: 3 },
  ];
  const ls = [
    lesson("p1", "a", { trackId: "t1" }), lesson("p2", "b", { trackId: "t1" }),
    lesson("m1", "a", { trackId: "t2" }), lesson("m2", "b", { trackId: "t2", status: "draft" }),
  ];

  it("트랙이 하나뿐이면 선택지가 하나(화면은 숨김)", () => {
    expect(roadmapTrackOptions([lesson("x", "a")], [])).toHaveLength(1);
    expect(roadmapTrackOptions(ls.slice(0, 2), tracks)).toHaveLength(1);
  });

  it("레슨이 있는 트랙만 순서대로, 진행도는 게시된 레슨만 센다", () => {
    const opts = roadmapTrackOptions(ls, tracks, new Set(["p1", "m1", "m2"]));
    expect(opts.map((o) => [o.name, o.done, o.total])).toEqual([["초급", 1, 2], ["중급", 1, 1]]);
  });

  it("편집자(includeEmpty)에게는 빈 트랙도 보이고 초안 칸이 지도에 들어가지만 분모에는 안 들어간다", () => {
    const r = buildRoadmap(ls, units, tracks, { wanted: "t2", includeEmpty: true, completed: new Set(["m1"]) });
    expect(r.options.map((o) => o.name)).toEqual(["초급", "중급", "심화"]);
    expect(r.trackId).toBe("t2");
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["m1", "m2"]);
    expect(r.options.find((o) => o.trackId === "t2")).toMatchObject({ done: 1, total: 1 });
    expect(r.options.find((o) => o.trackId === "t3")).toMatchObject({ done: 0, total: 0 });
  });

  it("?track= 값: 기본 트랙은 default, 모르는 값은 첫 선택지", () => {
    const withDefault = [lesson("d", "a"), ...ls];
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "t1" }).trackId).toBe("t1");
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "default" }).trackId).toBeNull();
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "nope" }).trackId).toBeNull();
    expect(buildRoadmap(ls, units, tracks, { wanted: "nope" }).trackId).toBe("t1");
    expect(pickRoadmapTrack([], "t1")).toBeNull();
  });
});

describe("nextLessonOf", () => {
  const units = [unit("u1", 1), unit("u2", 2)];
  const tracks: Track[] = [{ id: "t1", subjectId: "s", name: "심화", level: 1, sort: 1 }];
  const build = (lessons: LessonMeta[], wanted?: string) => buildRoadmap(lessons, units, tracks, { wanted }).stops;

  it("단원 순서대로 다음 레슨을 준다", () => {
    const stops = build([lesson("b", "u2"), lesson("a", "u1")]);
    expect(nextLessonOf(stops, "a")).toEqual({ lessonId: "b", title: "b", unitId: "u2", slug: null });
  });
  it("마지막 레슨이면 null", () => {
    expect(nextLessonOf(build([lesson("a", "u1"), lesson("b", "u2")]), "b")).toBeNull();
  });
  it("초안은 건너뛴다", () => {
    const stops = build([lesson("a", "u1"), lesson("d", "u1", { status: "draft", title: "초안" }), lesson("c", "u2")]);
    expect(nextLessonOf(stops, "a")?.lessonId).toBe("c");
  });
  it("뒤에 초안만 있으면 null", () => {
    expect(nextLessonOf(build([lesson("a", "u1"), lesson("d", "u2", { status: "draft" })]), "a")).toBeNull();
  });
  it("같은 트랙 안에서만 이어진다", () => {
    const lessons = [lesson("a", "u1"), lesson("x", "u1", { trackId: "t1" }), lesson("y", "u2", { trackId: "t1" })];
    expect(nextLessonOf(build(lessons, "t1"), "x")?.lessonId).toBe("y");
    expect(nextLessonOf(build(lessons, "t1"), "a")).toBeNull();
    expect(nextLessonOf(build(lessons, "default"), "a")).toBeNull();
  });
  it("지도에 없는 레슨이면 null", () => {
    expect(nextLessonOf(build([lesson("a", "u1")]), "zzz")).toBeNull();
  });
});
