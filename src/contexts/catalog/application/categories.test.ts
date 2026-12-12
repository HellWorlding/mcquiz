import { describe, expect, it } from "vitest";
import { admin, fakeDeps, user } from "./fakes.test-util";
import { createCategory, deleteCategory, listCategories, modeOverview, moveCategory, renameCategory, setSubjectCategory, setSubjectShortName } from "./categories";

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

describe("대분류 관리 use case", () => {
  const seed = () => ({
    subjects: [
      ...subjects.map((s) => ({ ...s })),
      { id: "p1", name: "내 과목", visibility: "personal" as const, createdAt: "", examOnly: false, ownerId: "user" },
    ],
    categories: categories.map((c) => ({ ...c })),
  });

  it("만들기: 이름을 다듬어 맨 뒤 순서로 만든다", async () => {
    const f = fakeDeps(admin, seed());
    const r = await createCategory(f.deps, { name: "  셋째 갈래 " });
    expect(r).toMatchObject({ ok: true, data: { name: "셋째 갈래", sort: 3 } });
    expect((await listCategories(f.deps)).map((c) => c.name)).toEqual(["첫 갈래", "둘째 갈래", "셋째 갈래"]);
  });

  it("만들기·이름 바꾸기: 빈 이름·40자 초과·같은 이름은 알기 쉬운 문구로 거부", async () => {
    const f = fakeDeps(admin, seed());
    expect(await createCategory(f.deps, { name: " " })).toEqual({ ok: false, error: "대분류 이름을 입력하세요." });
    expect((await createCategory(f.deps, { name: "가".repeat(41) })).ok).toBe(false);
    expect(await createCategory(f.deps, { name: "첫 갈래" })).toEqual({ ok: false, error: "이미 있는 대분류 이름입니다: 첫 갈래" });
    expect(await renameCategory(f.deps, { id: "c2", name: "첫 갈래" })).toEqual({ ok: false, error: "이미 있는 대분류 이름입니다: 첫 갈래" });
    expect(await renameCategory(f.deps, { id: "c2", name: "" })).toEqual({ ok: false, error: "대분류 이름을 입력하세요." });
    expect(f.categories.map((c) => c.name)).toEqual(["첫 갈래", "둘째 갈래"]);
  });

  it("DB 유일 제약 오류(동시에 만든 경우)도 같은 문구로 바꾼다", async () => {
    const f = fakeDeps(admin, seed());
    f.deps.categories.list = async () => []; // 미리 확인을 통과시킨다
    expect(await createCategory(f.deps, { name: "첫 갈래" })).toEqual({ ok: false, error: "이미 있는 대분류 이름입니다: 첫 갈래" });
  });

  it("이름 바꾸기: 바뀌고, 같은 이름이면 그대로, 없는 대분류는 거부", async () => {
    const f = fakeDeps(admin, seed());
    expect(await renameCategory(f.deps, { id: "c1", name: " 새 갈래 " })).toEqual({ ok: true, data: undefined });
    expect(await renameCategory(f.deps, { id: "c1", name: "새 갈래" })).toEqual({ ok: true, data: undefined });
    expect(f.categories[0].name).toBe("새 갈래");
    expect(await renameCategory(f.deps, { id: "none", name: "없음" })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
  });

  it("순서: sort 가 서로 다르면 두 행만 맞바꾼다 (나머지는 쓰지 않는다)", async () => {
    const f = fakeDeps(admin, { categories: [{ id: "a", name: "가", sort: 2, createdAt: "" }, { id: "b", name: "나", sort: 5, createdAt: "" }, { id: "c", name: "다", sort: 9, createdAt: "" }] });
    const written: string[] = [];
    const update = f.deps.categories.update;
    f.deps.categories.update = async (id, patch) => { written.push(id); await update(id, patch); };
    expect((await moveCategory(f.deps, { id: "c", direction: "up" })).ok).toBe(true);
    expect((await listCategories(f.deps)).map((c) => `${c.id}${c.sort}`)).toEqual(["a2", "c5", "b9"]);
    expect(written.sort()).toEqual(["b", "c"]);
    expect((await moveCategory(f.deps, { id: "a", direction: "up" })).ok).toBe(true);
    expect(written).toHaveLength(2);
  });

  it("그 사이 지워진 대분류(바뀐 행 0)는 성공으로 답하지 않는다", async () => {
    const f = fakeDeps(admin, seed());
    const list = f.deps.categories.list;
    f.deps.categories.list = async () => [...(await list()), { id: "gone", name: "사라진 갈래", sort: 9, createdAt: "" }];
    expect(await renameCategory(f.deps, { id: "gone", name: "새 이름" })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
    expect(await deleteCategory(f.deps, { id: "gone" })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
    expect((await moveCategory(f.deps, { id: "gone", direction: "up" })).ok).toBe(false);
  });

  it("순서: 같은 sort 가 섞여 있으면 옮기고 1..n 으로 다시 매긴다. 끝에서는 그대로", async () => {
    const f = fakeDeps(admin, { categories: [{ id: "a", name: "가", sort: 0, createdAt: "" }, { id: "b", name: "나", sort: 0, createdAt: "" }, { id: "c", name: "다", sort: 5, createdAt: "" }] });
    const order = async () => (await listCategories(f.deps)).map((c) => `${c.id}${c.sort}`);
    expect((await moveCategory(f.deps, { id: "c", direction: "up" })).ok).toBe(true);
    expect(await order()).toEqual(["a1", "c2", "b3"]);
    expect((await moveCategory(f.deps, { id: "a", direction: "up" })).ok).toBe(true);
    expect((await moveCategory(f.deps, { id: "b", direction: "down" })).ok).toBe(true);
    expect(await order()).toEqual(["a1", "c2", "b3"]);
    expect((await moveCategory(f.deps, { id: "a", direction: "down" })).ok).toBe(true);
    expect(await order()).toEqual(["c1", "a2", "b3"]);
    expect(await moveCategory(f.deps, { id: "none", direction: "up" })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
  });

  it("지우기: 그 대분류의 과목은 대분류 없음이 된다", async () => {
    const f = fakeDeps(admin, seed());
    expect(await deleteCategory(f.deps, { id: "c1" })).toEqual({ ok: true, data: undefined });
    expect(f.categories.map((c) => c.id)).toEqual(["c2"]);
    expect(f.subjects.find((s) => s.id === "s1")?.categoryId).toBeNull();
    expect((await deleteCategory(f.deps, { id: "c1" })).ok).toBe(false);
  });

  it("과목 배정: 배정·해제, 없는 대분류·없는 과목·개인 과목은 거부", async () => {
    const f = fakeDeps(admin, seed());
    expect(await setSubjectCategory(f.deps, { subjectId: "s1", categoryId: "c2" })).toEqual({ ok: true, data: undefined });
    expect(f.subjects[0].categoryId).toBe("c2");
    expect(await setSubjectCategory(f.deps, { subjectId: "s1", categoryId: null })).toEqual({ ok: true, data: undefined });
    expect(f.subjects[0].categoryId).toBeNull();
    expect(await setSubjectCategory(f.deps, { subjectId: "s1", categoryId: "none" })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
    expect(await setSubjectCategory(f.deps, { subjectId: "none", categoryId: "c1" })).toEqual({ ok: false, error: "과목을 찾을 수 없습니다." });
    const personal = await setSubjectCategory(f.deps, { subjectId: "p1", categoryId: "c1" });
    expect(personal.ok === false && personal.error).toContain("개인 과목은 대분류를 가질 수 없습니다");
    expect(f.subjects.find((s) => s.id === "p1")?.categoryId).toBeUndefined();
  });

  it("짧은 이름: 다듬어 저장, 빈 값은 지우기, 40자 초과는 거부", async () => {
    const f = fakeDeps(admin, seed());
    expect(await setSubjectShortName(f.deps, { subjectId: "s2", shortName: " 닫힌 " })).toEqual({ ok: true, data: undefined });
    expect(f.subjects[1].shortName).toBe("닫힌");
    expect(await setSubjectShortName(f.deps, { subjectId: "s2", shortName: "  " })).toEqual({ ok: true, data: undefined });
    expect(f.subjects[1].shortName).toBeNull();
    expect((await setSubjectShortName(f.deps, { subjectId: "s2", shortName: "가".repeat(41) })).ok).toBe(false);
    expect(await setSubjectShortName(f.deps, { subjectId: "none", shortName: "x" })).toEqual({ ok: false, error: "과목을 찾을 수 없습니다." });
    expect(await setSubjectShortName(f.deps, { subjectId: "p1", shortName: "x" })).toEqual({ ok: false, error: "개인 과목에는 짧은 이름을 붙일 수 없습니다." });
    expect(f.subjects.find((s) => s.id === "p1")?.shortName).toBeUndefined();
  });

  it("관리자가 아니면 모든 쓰기를 거부하고 아무것도 바뀌지 않는다 (비로그인은 로그인 요구)", async () => {
    for (const [who, error] of [[user, "관리자만 할 수 있습니다."], [null, "로그인이 필요합니다."]] as const) {
      const f = fakeDeps(who, seed());
      const results = [
        await createCategory(f.deps, { name: "몰래" }),
        await renameCategory(f.deps, { id: "c1", name: "몰래" }),
        await moveCategory(f.deps, { id: "c2", direction: "up" }),
        await deleteCategory(f.deps, { id: "c1" }),
        await setSubjectCategory(f.deps, { subjectId: "s1", categoryId: "c2" }),
        await setSubjectShortName(f.deps, { subjectId: "s1", shortName: "몰래" }),
      ];
      for (const r of results) expect(r).toEqual({ ok: false, error });
      expect(f.categories).toEqual(categories);
      expect(f.subjects.slice(0, 2)).toEqual(subjects);
    }
  });
});
