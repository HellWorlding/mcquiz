import { describe, expect, it } from "vitest";
import type { AddressedSubject } from "../domain/address";
import type { Unit } from "../domain/types";
import { resolveOldCategory, resolveSubjectPath, type AddressDeps } from "./address";

const SID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const subj = (p: Partial<AddressedSubject> = {}): AddressedSubject => ({ id: SID, slug: "database-internals", categoryId: "c1", categorySlug: "cs", personal: false, examOnly: false, ...p });
const unit = (id: string, parentId: string | null, slug: string | null): Unit => ({ id, subjectId: SID, parentId, no: null, title: id, sort: 0, priority: null, slug });

/** 인메모리 주소 포트: subjects 는 읽을 수 있는 과목만(RLS 를 흉내), history 는 `${kind}:${scope}:${slug}` → id */
function fake(subjects: AddressedSubject[], units: Unit[] = [], history: Record<string, string> = {}) {
  const calls = { units: 0 };
  const deps: AddressDeps = {
    addresses: {
      async subject(seg) {
        return subjects.find((s) => s.slug === seg || s.id === seg) ?? null;
      },
      async oldSlug(kind, slug, scope) {
        return history[`${kind}:${scope}:${slug}`] ?? null;
      },
    },
    units: {
      async list() {
        calls.units++;
        return units;
      },
    },
  };
  return { deps, calls };
}

describe("키워드 주소 풀기 (use case)", () => {
  it("지금 주소면 exact, 단원 목록은 단원 칸이 있을 때만 읽는다", async () => {
    const { deps, calls } = fake([subj()]);
    const r = await resolveSubjectPath(deps, { category: "cs", subject: "database-internals" });
    expect(r).toMatchObject({ ok: true, data: { exact: true, unitId: null, units: null, segments: ["cs", "database-internals"] } });
    expect(calls.units).toBe(0);
  });

  it("id 칸·틀린 대분류 칸은 지금 주소로 넘길 값을 준다", async () => {
    const { deps } = fake([subj()]);
    expect(await resolveSubjectPath(deps, { category: "", subject: SID })).toMatchObject({ ok: true, data: { exact: false, segments: ["cs", "database-internals"] } });
    expect(await resolveSubjectPath(deps, { category: "ai", subject: "database-internals" })).toMatchObject({ ok: true, data: { exact: false } });
  });

  it("개인 과목은 etc, 키워드가 빈 과목은 id 칸", async () => {
    const { deps } = fake([subj({ slug: "my-notes", personal: true, categoryId: null, categorySlug: null }), subj({ id: "s2", slug: null, categoryId: null, categorySlug: null })]);
    expect(await resolveSubjectPath(deps, { category: "etc", subject: "my-notes" })).toMatchObject({ ok: true, data: { exact: true, segments: ["etc", "my-notes"] } });
    expect(await resolveSubjectPath(deps, { category: "etc", subject: "s2" })).toMatchObject({ ok: true, data: { exact: true, segments: ["etc", "s2"] } });
  });

  it("단원 칸: 키워드·id·키워드 없는 단원의 id, 옛 키워드는 지금 주소로", async () => {
    const units = [unit("a1111111-0000-4000-8000-000000000001", null, "ch06-rag"), unit("a1111111-0000-4000-8000-000000000002", "a1111111-0000-4000-8000-000000000001", null)];
    const [u1, u2] = units.map((u) => u.id);
    const { deps } = fake([subj()], units, { [`unit:${SID}:ch06-retrieval`]: u1 });
    const exact = await resolveSubjectPath(deps, { category: "cs", subject: "database-internals", units: ["ch06-rag", u2] });
    expect(exact).toMatchObject({ ok: true, data: { exact: true, unitId: u2, segments: ["cs", "database-internals", "ch06-rag", u2] } });
    if (exact.ok) expect(exact.data?.units).toHaveLength(2);
    expect(await resolveSubjectPath(deps, { category: "cs", subject: "database-internals", units: [u1] })).toMatchObject({ ok: true, data: { exact: false, unitId: u1 } });
    expect(await resolveSubjectPath(deps, { category: "cs", subject: "database-internals", units: ["ch06-retrieval", u2] })).toMatchObject({ ok: true, data: { exact: false, unitId: u2 } });
    expect(await resolveSubjectPath(deps, { category: "cs", subject: "database-internals", units: ["nope"] })).toEqual({ ok: true, data: null });
  });

  it("옛 과목 키워드는 기록으로, 읽을 수 없는 과목은 없는 것과 같다(null)", async () => {
    const { deps } = fake([subj()], [], { "subject:null:db-internals": SID });
    expect(await resolveSubjectPath(deps, { category: "cs", subject: "db-internals" })).toMatchObject({ ok: true, data: { exact: false, subject: { id: SID } } });
    expect(await resolveSubjectPath(deps, { category: "cs", subject: "secret-subject" })).toEqual({ ok: true, data: null });
  });

  it("uuid 모양 칸은 id 뿐: 못 찾으면 옛 키워드 기록을 보지 않는다", async () => {
    const { deps } = fake([]);
    let asked = 0;
    deps.addresses.oldSlug = async () => (asked++, null);
    expect(await resolveSubjectPath(deps, { category: "cs", subject: SID })).toEqual({ ok: true, data: null });
    expect(asked).toBe(0);
  });

  it("옛 대분류 키워드, 포트 오류는 Result 로", async () => {
    const { deps } = fake([], [], { "category:null:compsci": "c1" });
    expect(await resolveOldCategory(deps, "compsci")).toEqual({ ok: true, data: "c1" });
    const broken: AddressDeps = { ...deps, addresses: { ...deps.addresses, subject: () => Promise.reject(new Error("db down")) } };
    expect(await resolveSubjectPath(broken, { category: "cs", subject: "x" })).toEqual({ ok: false, error: "db down" });
  });
});
