import { describe, expect, it } from "vitest";
import type { ModeCategory, ModeOverview, ModeSubject } from "./category";
import { shellStep, toShellOverview } from "./shell";

const sub = (id: string, name: string, shortName: string | null = null): ModeSubject => ({
  id,
  name,
  shortName,
  label: shortName ?? name,
  visibility: "public",
  examOnly: false,
  contentCount: 3,
});
const cat = (id: string | null, name: string | null, subjects: ModeSubject[]): ModeCategory => ({ id, name, subjects });
const overview = (o: Partial<ModeOverview>): ModeOverview => ({ roadmap: [], summary: [], practice: [], exam: [], ...o });

describe("toShellOverview", () => {
  it("이름만 남기고 id·개수는 뺀다. 대분류 없음은 none", () => {
    const shell = toShellOverview(overview({ practice: [cat("c1", "가상 대분류", [sub("s1", "가상 과목 하나", "하나")]), cat(null, null, [sub("s2", "가상 과목 둘")])] }));
    expect(shell.practice).toEqual([
      { param: "c1", name: "가상 대분류", subjects: [{ label: "하나", name: "가상 과목 하나" }] },
      { param: "none", name: null, subjects: [{ label: "가상 과목 둘", name: "가상 과목 둘" }] },
    ]);
    expect(shell.exam).toEqual([]);
    expect(JSON.stringify(shell)).not.toContain("contentCount");
  });
});

describe("shellStep", () => {
  const shell = toShellOverview(
    overview({
      practice: [cat("c1", "가", [sub("s1", "하나"), sub("s2", "둘")]), cat("c2", "나", [sub("s3", "셋")])],
      summary: [cat("c1", "가", [sub("s1", "하나")])],
    }),
  );
  it("공개 목록이 없거나 모드가 틀리면 unknown (회색 틀)", () => {
    expect(shellStep(null, "practice", null)).toEqual({ kind: "unknown" });
    expect(shellStep(shell, "nope", null)).toEqual({ kind: "unknown" });
    expect(shellStep(shell, "exam", null)).toEqual({ kind: "unknown" });
  });
  it("대분류가 여럿이면 대분류 카드", () => {
    const s = shellStep(shell, "practice", null);
    expect(s.kind).toBe("categories");
    if (s.kind === "categories") expect(s.categories.map((c) => c.param)).toEqual(["c1", "c2"]);
  });
  it("대분류가 하나면 과목 카드 (과목 하나여도 틀은 카드로 둔다)", () => {
    const s = shellStep(shell, "summary", null);
    expect(s.kind).toBe("subjects");
  });
  it("cat 을 고르면 그 대분류의 과목, 공개 목록에 없으면 unknown", () => {
    const s = shellStep(shell, "practice", "c2");
    expect(s.kind === "subjects" && s.category.subjects.map((x) => x.label)).toEqual(["셋"]);
    expect(shellStep(shell, "practice", "c9")).toEqual({ kind: "unknown" });
  });
});
