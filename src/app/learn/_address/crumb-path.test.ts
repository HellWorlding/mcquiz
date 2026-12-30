import { describe, expect, it } from "vitest";
import { buildCrumbs } from "./crumb-path";

const address = { category: "science", subject: "space-physics" };
const units = [
  { id: "u1", parentId: null, slug: "orbits", title: "궤도" },
  { id: "u2", parentId: "u1", slug: "kepler", title: "케플러 법칙" },
  { id: "u3", parentId: null, slug: null, title: "키워드 없는 단원" },
  { id: "u4", parentId: "u3", slug: "tides", title: "조석" },
];
const base = { address, categoryName: "과학", otherName: "기타" };

describe("경로 한 줄의 칸", () => {
  it("과목 화면: 대분류(링크) › 과목(지금 화면)", () => {
    expect(buildCrumbs("practice", { ...base, subjectName: "우주 물리" })).toEqual([
      { name: "과학", href: "/learn/practice/science" },
      { name: "우주 물리", href: null },
    ]);
  });

  it("대분류 없음·개인 과목(etc)은 기타, 대분류 이름을 모르면 칸 키워드", () => {
    expect(buildCrumbs("exam", { ...base, address: { category: "etc", subject: "my-notes" }, categoryName: null, subjectName: "내 과목" })[0]).toEqual({
      name: "기타",
      href: "/learn/exam/etc",
    });
    expect(buildCrumbs("exam", { ...base, categoryName: null, subjectName: "우주 물리" })[0].name).toBe("science");
  });

  it("요약 강 화면: 단원 칸은 최상위부터 링크, 마지막 단원은 지금 화면", () => {
    expect(buildCrumbs("summary", { ...base, subjectName: "우주 물리", units, unitId: "u2" })).toEqual([
      { name: "과학", href: "/learn/summary/science" },
      { name: "우주 물리", href: "/learn/summary/science/space-physics" },
      { name: "궤도", href: "/learn/summary/science/space-physics/orbits" },
      { name: "케플러 법칙", href: null },
    ]);
  });

  it("키워드가 빈 단원은 id 칸으로 잇는다", () => {
    expect(buildCrumbs("summary", { ...base, subjectName: "우주 물리", units, unitId: "u4" }).slice(2)).toEqual([
      { name: "키워드 없는 단원", href: "/learn/summary/science/space-physics/u3" },
      { name: "조석", href: null },
    ]);
  });

  it("레슨 화면: 단원 화면이 없는 모드(로드맵)의 단원 칸은 이름만, 레슨이 지금 화면", () => {
    expect(buildCrumbs("roadmap", { ...base, subjectName: "우주 물리", units, unitId: "u2", lessonTitle: "타원 궤도" })).toEqual([
      { name: "과학", href: "/learn/roadmap/science" },
      { name: "우주 물리", href: "/learn/roadmap/science/space-physics" },
      { name: "궤도", href: null },
      { name: "케플러 법칙", href: null },
      { name: "타원 궤도", href: null },
    ]);
  });

  it("주소는 칸마다 인코딩한다", () => {
    expect(buildCrumbs("practice", { ...base, address: { category: "a b", subject: "c/d" }, subjectName: "x" }).map((c) => c.href)).toEqual(["/learn/practice/a%20b", null]);
  });

  it("대분류 화면(과목 이름 없음)은 대분류 한 칸이 지금 화면", () => {
    expect(buildCrumbs("roadmap", base)).toEqual([{ name: "과학", href: null }]);
  });
});
