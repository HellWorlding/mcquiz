import { describe, expect, it } from "vitest";
import { buildCrumbs } from "./crumb-path";

const address = { category: "science", subject: "space-physics" };
const units = [
  { id: "u1", parentId: null, title: "궤도" },
  { id: "u2", parentId: "u1", title: "케플러 법칙" },
];
const base = { address, categoryName: "과학", otherName: "기타", subjectName: "우주 물리" };

describe("경로 한 줄의 칸", () => {
  it("과목 화면: 대분류(링크) › 과목(지금 화면)", () => {
    expect(buildCrumbs("practice", base)).toEqual([
      { name: "과학", href: "/learn/practice/science" },
      { name: "우주 물리", href: null },
    ]);
  });

  it("대분류 없음·개인 과목(etc)은 기타, 대분류 이름을 모르면 칸 키워드", () => {
    expect(buildCrumbs("exam", { ...base, address: { category: "etc", subject: "my-notes" }, categoryName: null })[0]).toEqual({ name: "기타", href: "/learn/exam/etc" });
    expect(buildCrumbs("exam", { ...base, categoryName: null })[0].name).toBe("science");
  });

  it("요약 강 화면: 단원 칸은 최상위부터 이름만(링크 아님), 대분류·과목만 링크", () => {
    expect(buildCrumbs("summary", { ...base, units, unitId: "u2" })).toEqual([
      { name: "과학", href: "/learn/summary/science" },
      { name: "우주 물리", href: "/learn/summary/science/space-physics" },
      { name: "궤도", href: null },
      { name: "케플러 법칙", href: null },
    ]);
  });

  it("레슨 화면: 단원 칸은 이름만, 레슨이 지금 화면", () => {
    expect(buildCrumbs("roadmap", { ...base, units, unitId: "u2", lessonTitle: "타원 궤도" })).toEqual([
      { name: "과학", href: "/learn/roadmap/science" },
      { name: "우주 물리", href: "/learn/roadmap/science/space-physics" },
      { name: "궤도", href: null },
      { name: "케플러 법칙", href: null },
      { name: "타원 궤도", href: null },
    ]);
  });

  it("모르는 단원이면 단원 칸 없이 과목이 지금 화면", () => {
    expect(buildCrumbs("summary", { ...base, units, unitId: "nope" }).map((c) => c.href)).toEqual(["/learn/summary/science", null]);
  });

  it("주소는 칸마다 인코딩한다", () => {
    expect(buildCrumbs("practice", { ...base, address: { category: "a b", subject: "c/d" } }).map((c) => c.href)).toEqual(["/learn/practice/a%20b", null]);
  });
});
