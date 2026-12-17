import { describe, expect, it } from "vitest";
import { admin, fakeDeps, unit, user } from "./fakes.test-util";
import { ensureUnitPaths, planUnitPaths } from "./unit-paths";

const seed = [unit("c4", "s", null, 4, "04 컴파일")];
const P = [["04 컴파일", "01 컴파일러"], ["04 컴파일", "02 링커"]];

describe("단원 경로", () => {
  it("plan: 아무것도 만들지 않고 없는 제목만 알려 준다 (앞 경로가 만들 것은 공유)", async () => {
    const f = fakeDeps(admin, { units: seed });
    const r = await planUnitPaths(f.deps, "s", [...P, P[0]]);
    expect(r.ok && r.data.map((x) => [x.unitId, x.missing])).toEqual([[null, ["01 컴파일러"]], [null, ["02 링커"]], [expect.stringContaining("plan:"), []]]);
    expect(f.units).toHaveLength(1);
  });
  it("ensure: 없는 단원만 보낸 순서로 만들고, 다시 보내면 그대로", async () => {
    const f = fakeDeps(admin, { units: seed });
    expect(await ensureUnitPaths(f.deps, "s", P)).toEqual({ ok: true, data: { created: 2, existing: 0 } });
    const kids = f.units.filter((u) => u.parentId === "c4");
    expect(kids.map((u) => u.title)).toEqual(["01 컴파일러", "02 링커"]);
    expect(kids[0].sort).toBeLessThan(kids[1].sort);
    expect(await ensureUnitPaths(f.deps, "s", P)).toEqual({ ok: true, data: { created: 0, existing: 2 } });
    expect(f.units).toHaveLength(3);
  });
  it("ensure: 관리자가 아니면 거부", async () => {
    const f = fakeDeps(user, { units: seed });
    expect((await ensureUnitPaths(f.deps, "s", P)).ok).toBe(false);
    expect(f.units).toHaveLength(1);
  });
});
