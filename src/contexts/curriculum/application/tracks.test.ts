import { describe, expect, it } from "vitest";
import type { Track } from "../domain/lesson";
import { fakeDeps, learner } from "./fakes.test-util";
import { createTrack, moveTrack, renameTrack } from "./tracks";

const tr = (id: string, name: string, sort: number): Track => ({ id, subjectId: "s1", name, level: sort + 1, sort });

describe("트랙 쓰기 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    const deps = fakeDeps(null, { editor: true });
    expect((await createTrack(deps, { subjectId: "s1", name: "초급" })).ok).toBe(false);
    expect((await renameTrack(deps, { subjectId: "s1", trackId: "t1", name: "x" })).ok).toBe(false);
    expect((await moveTrack(deps, { subjectId: "s1", trackId: "t1", direction: "up" })).ok).toBe(false);
  });

  it("편집자가 아니면 0행 쓰기를 실패로 돌려준다", async () => {
    const deps = fakeDeps(learner, { tracks: [tr("t1", "초급", 0), tr("t2", "중급", 1)] });
    expect((await createTrack(deps, { subjectId: "s1", name: "심화" })).ok).toBe(false);
    expect((await renameTrack(deps, { subjectId: "s1", trackId: "t1", name: "입문" })).ok).toBe(false);
    expect((await moveTrack(deps, { subjectId: "s1", trackId: "t2", direction: "up" })).ok).toBe(false);
  });

  it("만들기: 이름을 다듬고 맨 뒤에 놓으며, 빈 이름·같은 이름은 거부", async () => {
    const deps = fakeDeps(learner, { tracks: [tr("t1", "초급", 0)], editor: true });
    const r = await createTrack(deps, { subjectId: "s1", name: "  중급 " });
    expect(r.ok && r.data).toMatchObject({ name: "중급", sort: 1, level: 2 });
    expect((await createTrack(deps, { subjectId: "s1", name: "  " })).ok).toBe(false);
    const dup = await createTrack(deps, { subjectId: "s1", name: "초급" });
    expect(dup).toEqual({ ok: false, error: "같은 이름의 트랙이 이미 있습니다." });
  });

  it("이름 바꾸기와 순서 옮기기", async () => {
    const deps = fakeDeps(learner, { tracks: [tr("t1", "초급", 0), tr("t2", "중급", 1)], editor: true });
    const n = await renameTrack(deps, { subjectId: "s1", trackId: "t2", name: "중급A" });
    expect(n.ok && n.data.name).toBe("중급A");
    expect((await renameTrack(deps, { subjectId: "s1", trackId: "nope", name: "x" })).ok).toBe(false);
    const m = await moveTrack(deps, { subjectId: "s1", trackId: "t2", direction: "up" });
    expect(m.ok && m.data.map((t) => t.id)).toEqual(["t2", "t1"]);
    const end = await moveTrack(deps, { subjectId: "s1", trackId: "t2", direction: "up" });
    expect(end.ok && end.data.map((t) => t.id)).toEqual(["t2", "t1"]);
  });
});
