import { describe, expect, it } from "vitest";
import { fakeDeps, user } from "./fakes.test-util";
import { listCategories, modeOverview } from "./categories";

const subjects = [
  { id: "s1", name: "열린 과목", visibility: "public" as const, createdAt: "", examOnly: false, categoryId: "c1", shortName: "열린" },
  { id: "s2", name: "닫힌 과목", visibility: "restricted" as const, createdAt: "", examOnly: false, categoryId: "c2" },
];
const categories = [
  { id: "c1", name: "첫 갈래", sort: 1, createdAt: "" },
  { id: "c2", name: "둘째 갈래", sort: 2, createdAt: "" },
];

describe("모드 읽기 모델 use case", () => {
  it("로그인 사용자는 일반 읽기 모델을 한 번 묻고 대분류별로 묶는다", async () => {
    const f = fakeDeps(user, { subjects, categories });
    const o = await modeOverview(f.deps);
    expect(f.overviewCalls).toEqual([{ publicOnly: false }]);
    expect(o.practice.map((c) => c.name)).toEqual(["첫 갈래", "둘째 갈래"]);
    expect(o.practice[0].subjects[0].label).toBe("열린");
    expect(o.roadmap).toEqual([]);
  });

  it("게스트는 게스트용 읽기 모델만 묻고 공개 과목의 대분류만 받는다", async () => {
    const f = fakeDeps(null, { subjects, categories });
    const o = await modeOverview(f.deps);
    expect(f.overviewCalls).toEqual([{ publicOnly: true }]);
    expect(o.practice.map((c) => c.name)).toEqual(["첫 갈래"]);
    expect(await listCategories(f.deps)).toEqual([]);
  });

  it("대분류 목록은 sort 순", async () => {
    const f = fakeDeps(user, { subjects, categories: [...categories].reverse() });
    expect((await listCategories(f.deps)).map((c) => c.id)).toEqual(["c1", "c2"]);
  });
});
