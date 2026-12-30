import { describe, expect, it } from "vitest";
import { categoryHref, childBySegment, isUuid, modeHref, sameSegments, splitLessonSegments, subjectAddress, subjectHref, unitSegments } from "./address";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const U = (id: string, parentId: string | null, slug: string | null) => ({ id, parentId, slug });

describe("키워드 주소 만들기", () => {
  it("대분류 키워드/과목 키워드, 모드 목록·대분류 화면", () => {
    const a = subjectAddress({ id: "s1", slug: "database-internals", categoryId: "c1" }, "cs");
    expect(a).toEqual({ category: "cs", subject: "database-internals" });
    expect(subjectHref("practice", a)).toBe("/learn/practice/cs/database-internals");
    expect(subjectHref("summary", a, "ch03-file-formats")).toBe("/learn/summary/cs/database-internals/ch03-file-formats");
    expect(subjectHref("roadmap", a, "print")).toBe("/learn/roadmap/cs/database-internals/print");
    expect(modeHref("exam")).toBe("/learn/exam");
    expect(categoryHref("practice", { id: "c1", slug: "cs" })).toBe("/learn/practice/cs");
  });

  it("대분류 없는 과목과 개인 과목은 etc", () => {
    expect(subjectAddress({ id: "s1", slug: "physics", categoryId: null }, null)).toEqual({ category: "etc", subject: "physics" });
    expect(subjectAddress({ id: "s2", slug: "my-notes", ownerId: "u1", categoryId: null })).toEqual({ category: "etc", subject: "my-notes" });
    expect(subjectAddress({ id: "s3", slug: "my-notes", visibility: "personal", categoryId: "c1" }, "cs")).toEqual({ category: "etc", subject: "my-notes" });
    expect(categoryHref("practice", { id: null })).toBe("/learn/practice/etc");
  });

  it("키워드가 빈 칸은 id 로 채운다", () => {
    expect(subjectAddress({ id: "s1", slug: null, categoryId: "c1" }, null)).toEqual({ category: "c1", subject: "s1" });
    expect(categoryHref("roadmap", { id: "c1", slug: null })).toBe("/learn/roadmap/c1");
    const units = [U("u1", null, "ch06-rag"), U("u2", "u1", null), U("u3", "u2", "l-deep")];
    expect(unitSegments(units, "u3")).toEqual(["ch06-rag", "u2", "l-deep"]);
    expect(unitSegments(units, "missing")).toEqual([]);
    expect(unitSegments(units, null)).toEqual([]);
  });
});

describe("키워드 주소 풀기", () => {
  it("uuid 모양을 가린다", () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
    expect(isUuid("database-internals")).toBe(false);
    expect(isUuid(`${ID}x`)).toBe(false);
  });

  it("같은 부모 아래에서 키워드 또는 id 로 단원을 찾는다", () => {
    const units = [U(ID, null, "ch01-intro"), U("u2", ID, "ch01-intro"), U("u3", null, null)];
    expect(childBySegment(units, null, "ch01-intro")?.id).toBe(ID);
    expect(childBySegment(units, ID, "ch01-intro")?.id).toBe("u2");
    expect(childBySegment(units, null, ID.toUpperCase())?.id).toBe(ID);
    // id 칸은 uuid 모양일 때만 (키워드 없는 단원의 id 가 uuid 가 아니면 찾지 않는다)
    expect(childBySegment(units, null, "u3")).toBeNull();
    // uuid 모양 칸은 언제나 id 로 읽는다 (키워드는 uuid 모양일 수 없다)
    expect(childBySegment([U("u9", null, ID)], null, ID)).toBeNull();
    expect(childBySegment(units, "u2", "ch01-intro")).toBeNull();
  });

  it("레슨 칸 나누기: …/<단원 칸…>/lesson/<레슨 칸>", () => {
    expect(splitLessonSegments(["ch06-rag", "lesson", "l01-architecture"])).toEqual({ units: ["ch06-rag"], lesson: "l01-architecture" });
    expect(splitLessonSegments(["ch06", "sub", "lesson", ID])).toEqual({ units: ["ch06", "sub"], lesson: ID });
    expect(splitLessonSegments(["lesson", ID])).toEqual({ units: [], lesson: ID });
    expect(splitLessonSegments(["ch06", "l01"])).toBeNull();
    expect(splitLessonSegments(["ch06", "lesson", "l01", "x"])).toBeNull();
  });

  it("지금 주소와 같은지", () => {
    expect(sameSegments(["cs", "db"], ["cs", "db"])).toBe(true);
    expect(sameSegments(["cs", "db"], ["cs", ID])).toBe(false);
    expect(sameSegments(["cs"], ["cs", "db"])).toBe(false);
  });
});
