import { describe, expect, it } from "vitest";
import { checkSlugPlan, isReservedSlug, isSlug, slugBase, slugWords, subjectSlugPath, uniqueSlug, type SlugRow } from "./slug";

const ID = "3f9a0c12-0000-4000-8000-000000000000";

describe("주소 키워드 (Slug)", () => {
  it("형식: 소문자·숫자·하이픈 낱말, 60자까지", () => {
    expect(isSlug("database-internals")).toBe(true);
    expect(isSlug("ch01")).toBe(true);
    expect(isSlug("a".repeat(60))).toBe(true);
    expect(isSlug("a".repeat(61))).toBe(false);
    for (const bad of ["", "Upper", "a--b", "-a", "a-", "a_b", "한글", "a b"]) expect(isSlug(bad)).toBe(false);
    // uuid 모양은 주소에서 id 로 읽으므로 키워드가 될 수 없다 (한 칸 모자라거나 넘치면 키워드)
    expect(isSlug("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(false);
    expect(isSlug("0f8fad5b-d9cb-469f-a165-70867728950")).toBe(true);
    expect(isSlug("0f8fad5b-d9cb-469f-a165-70867728950e-2")).toBe(true);
  });

  it("낱말: 영어 소문자만, & · : 와 문장부호는 버리고 따옴표는 붙인다", () => {
    expect(slugWords("Listening & Speaking 2")).toEqual(["listening", "speaking", "2"]);
    expect(slugWords("SQL: Don't Panic!")).toEqual(["sql", "dont", "panic"]);
    expect(slugWords("한글 제목")).toEqual([]);
  });

  it("대분류·과목은 낱말 4개, 40자까지", () => {
    expect(slugBase("subject", { name: "Database Internals", id: ID })).toBe("database-internals");
    expect(slugBase("category", { name: "Computer Science & Engineering Basics Extra", id: ID })).toBe("computer-science-engineering-basics");
    expect(slugBase("subject", { name: "Supercalifragilistic Expialidocious Wonderful", id: ID })).toBe("supercalifragilistic-expialidocious");
    expect(slugBase("subject", { name: "x".repeat(50), id: ID })).toBe("x".repeat(40));
    expect(slugBase("subject", { name: "Unit 3", id: ID })).toBe("unit-3");
  });

  it("단원은 no 나 제목 앞 `01장` 으로 ch 번호, 레슨은 `5강` 으로 l 번호를 앞에 붙이고 번호 낱말은 뺀다", () => {
    expect(slugBase("unit", { name: "Indexes", no: 1, id: ID })).toBe("ch01-indexes");
    expect(slugBase("unit", { name: "01장 Storage Engines", id: ID })).toBe("ch01-storage-engines");
    expect(slugBase("unit", { name: "Chapter 12: B-Trees", no: 12, id: ID })).toBe("ch12-b-trees");
    expect(slugBase("unit", { name: "3. Joins", no: 3, id: ID })).toBe("ch03-joins");
    expect(slugBase("unit", { name: "Part 2", no: 2, id: ID })).toBe("ch02");
    expect(slugBase("unit", { name: "Big", no: 123, id: ID })).toBe("ch123-big");
    expect(slugBase("lesson", { name: "5강 Query Planning", id: ID })).toBe("l05-query-planning");
    expect(slugBase("lesson", { name: "Query Planning", id: ID })).toBe("query-planning");
  });

  it("NBSP·전각 공백 같은 유니코드 공백은 보통 공백과 같다 (SQL 과 같게)", () => {
    expect(slugBase("lesson", { name: "\u00a05강 Query\u00a0Planning", id: ID })).toBe("l05-query-planning");
    expect(slugBase("unit", { name: "\u30003장\u2003Joins", id: ID })).toBe("ch03-joins");
    expect(slugBase("unit", { name: "\ufeff7장 x", id: ID })).toBe("ch07-x");
    expect(slugBase("unit", { name: "７장 Full Width", id: ID })).toBe("full-width");
  });

  it("영어가 남지 않으면 번호만, 번호도 없으면 u-<id 앞 6자>", () => {
    expect(slugBase("unit", { name: "교육의 이해", no: 7, id: ID })).toBe("ch07");
    expect(slugBase("lesson", { name: "3강 교육의 이해", id: ID })).toBe("l03");
    expect(slugBase("unit", { name: "교육의 이해", id: ID })).toBe("u-3f9a0c");
    expect(slugBase("subject", { name: "한글 과목", id: ID.toUpperCase() })).toBe("u-3f9a0c");
  });

  it("과목: 개인 과목은 my-<기본>, 다른 과목은 앞의 my 낱말을 뗀다", () => {
    expect(slugBase("subject", { name: "Database Internals", id: ID, personal: true })).toBe("my-database-internals");
    expect(slugBase("subject", { name: "한글 과목", id: ID, personal: true })).toBe("my-u-3f9a0c");
    expect(slugBase("subject", { name: "My Notes", id: ID })).toBe("notes");
    expect(slugBase("subject", { name: "My my", id: ID })).toBe("u-3f9a0c");
    expect(slugBase("subject", { name: "My Notes", id: ID, personal: true })).toBe("my-notes");
    expect(slugBase("unit", { name: "My Notes", id: ID })).toBe("my-notes");
    expect(uniqueSlug("my-notes", (s) => s === "my-notes")).toBe("my-notes-2");
  });

  it("예약어: 대분류 etc·none, 단원 lesson·print (다른 종류에서는 쓸 수 있다)", () => {
    expect(isReservedSlug("category", "etc")).toBe(true);
    expect(isReservedSlug("category", "none")).toBe(true);
    expect(isReservedSlug("subject", "none")).toBe(false);
    expect(isReservedSlug("unit", "lesson")).toBe(true);
    expect(isReservedSlug("unit", "print")).toBe(true);
    expect(isReservedSlug("subject", "print")).toBe(false);
    expect(uniqueSlug(slugBase("unit", { name: "Print", id: ID }), (s) => isReservedSlug("unit", s))).toBe("print-2");
    expect(isReservedSlug("unit", "etc")).toBe(false);
    expect(isReservedSlug("lesson", "lesson")).toBe(false);
    expect(uniqueSlug(slugBase("unit", { name: "Lesson", id: ID }), (s) => isReservedSlug("unit", s))).toBe("lesson-2");
  });

  it("겹치면 -2, -3 을 붙이고 60자를 넘지 않는다", () => {
    const taken = new Set(["indexes", "indexes-2"]);
    expect(uniqueSlug("joins", (s) => taken.has(s))).toBe("joins");
    expect(uniqueSlug("indexes", (s) => taken.has(s))).toBe("indexes-3");
    const long = `${"a".repeat(29)}-${"b".repeat(30)}`;
    const got = uniqueSlug(long, (s) => s === long);
    expect(got).toBe(`${"a".repeat(29)}-${"b".repeat(28)}-2`);
    expect(isSlug(got)).toBe(true);
  });

  it("과목 키워드 경로: 대분류/과목, 대분류 없으면 etc/과목, 키워드가 비면 null", () => {
    expect(subjectSlugPath("intro-course", { slug: "languages" })).toBe("languages/intro-course");
    expect(subjectSlugPath("intro-course", null)).toBe("etc/intro-course");
    expect(subjectSlugPath(null, { slug: "languages" })).toBeNull();
    expect(subjectSlugPath(undefined, null)).toBeNull();
    expect(subjectSlugPath("intro-course", { slug: null })).toBeNull();
    expect(subjectSlugPath("intro-course", {})).toBeNull();
  });

  describe("적용 목록 검사", () => {
    const rows: SlugRow[] = [
      { kind: "category", id: "c1", scope: "", slug: null },
      { kind: "subject", id: "s1", scope: "", slug: "alpha" },
      { kind: "subject", id: "s2", scope: "", slug: null },
      { kind: "unit", id: "u1", scope: "s1:", slug: "ch01" },
      { kind: "unit", id: "u2", scope: "s2:", slug: null },
    ];

    it("바뀌는 것·그대로인 것을 나누고, 다른 범위의 같은 키워드는 허용한다", () => {
      const r = checkSlugPlan(rows, [
        { kind: "subject", id: "s1", slug: "alpha" },
        { kind: "subject", id: "s2", slug: "beta" },
        { kind: "unit", id: "u2", slug: "ch01" },
      ]);
      expect(r.errors).toEqual([]);
      expect(r.unchanged).toBe(1);
      expect(r.changes).toEqual([
        { kind: "subject", id: "s2", from: null, to: "beta" },
        { kind: "unit", id: "u2", from: null, to: "ch01" },
      ]);
    });

    it("서로 맞바꾸기는 허용한다", () => {
      const r = checkSlugPlan([...rows.slice(1, 2), { ...rows[2], slug: "beta" }], [
        { kind: "subject", id: "s1", slug: "beta" },
        { kind: "subject", id: "s2", slug: "alpha" },
      ]);
      expect(r.errors).toEqual([]);
      expect(r.changes).toHaveLength(2);
    });

    it("형식 오류·없는 id·두 번·같은 범위 겹침을 알린다", () => {
      const r = checkSlugPlan(rows, [
        { kind: "subject", id: "s2", slug: "alpha" },
        { kind: "unit", id: "nope", slug: "x" },
        { kind: "unit", id: "u1", slug: "Bad Slug" },
        { kind: "subject", id: "s2", slug: "alpha" },
        { kind: "subject", id: "s1", slug: "my-alpha" },
        { kind: "category", id: "c1", slug: "etc" },
        { kind: "unit", id: "u2", slug: "lesson" },
        { kind: "unit", id: "u2", slug: "print" },
        { kind: "category", id: "c1", slug: "0f8fad5b-d9cb-469f-a165-70867728950e" },
      ]);
      expect(r.errors).toHaveLength(9);
      expect(r.errors.filter((e) => e.includes("예약어"))).toHaveLength(3);
      expect(r.errors.filter((e) => e.includes("형식"))).toHaveLength(2);
      expect(r.errors.join("\n")).toMatch(/예약어/);
      expect(r.errors.join("\n")).toMatch(/개인 과목 전용/);
      expect(r.errors.join("\n")).toMatch(/겹침/);
      expect(r.errors.join("\n")).toMatch(/없는 항목/);
      expect(r.errors.join("\n")).toMatch(/형식/);
      expect(r.errors.join("\n")).toMatch(/두 번/);
    });
  });
});
