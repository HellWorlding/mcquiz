import { describe, expect, it } from "vitest";
import type { QuestionSet, Subject } from "@/contexts/catalog";
import { t } from "@/shared/i18n/messages";
import { err, ok, type Result } from "@/shared/result";
import { owner } from "./fakes.test-util";
import type { JobView } from "./ports";
import { deleteMySet, deleteOutcome, listMySets, type MySetsDeps } from "./my-sets";

const subj = (id: string, visibility: Subject["visibility"], ownerId: string | null): Subject => ({ id, name: id, visibility, createdAt: "t", ownerId, examOnly: false });
const set = (id: string, subjectId: string, n: number): QuestionSet => ({ id, subjectId, title: id, sourceFilename: null, createdBy: null, createdAt: "2026-12-01T00:00:00Z", questionCount: n });

let jobList: JobView[] = [];
function deps(user: MySetsDeps["user"], del: (ids: string[]) => Promise<Result<number>> = async (ids) => ok(ids.length)) {
  const calls: string[][] = [];
  const d: MySetsDeps = {
    user,
    catalog: {
      async listSubjects() { return [subj("pub", "public", null), subj("mine", "personal", "u1"), subj("theirs", "personal", "u2")]; },
      async listSets(id) { return ok(id === "mine" ? [set("s1", "mine", 3), set("empty", "mine", 0)] : [set("x", id, 5)]); },
      async setQuestionIds(id) { return id === "s1" ? ["q1", "q2", "q3"] : []; },
    },
    jobs: { async listMine() { return ok(jobList); } },
    personal: { async deleteUnrecorded(ids) { calls.push(ids); return del(ids); } },
  };
  return { d, calls };
}

describe("내 세트 목록", () => {
  it("과목의 세트 조회가 실패하면 빈 목록이 아니라 오류로 돌려준다", async () => {
    const d = deps(owner).d;
    d.catalog.listSets = async () => err("db down");
    const r = await listMySets(d);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("db down");
  });
  it("내 개인 과목만 보이고 빈 세트·남의 개인 과목·공개 과목은 빠진다", async () => {
    const r = await listMySets(deps(owner).d);
    expect(r).toEqual({ ok: true, data: [{ id: "mine", name: "mine", creating: false, sets: [{ id: "s1", title: "s1", questionCount: 3, createdAt: "2026-12-01T00:00:00Z", status: "done" }] }] });
  });
  it("진행 중 작업이 가리키는 개인 과목은 만드는 중, 끝난 작업은 아니다", async () => {
    const job = (status: JobView["status"], subjectId: string): JobView => ({ id: status, kind: "variant", status, errorCode: null, estimatedUsd: 0, spentUsd: 0, createdAt: "t", subjectId, items: [] });
    jobList = [job("done", "mine")];
    expect(((await listMySets(deps(owner).d)) as { data: { creating: boolean }[] }).data[0]?.creating).toBe(false);
    jobList = [job("running", "mine")];
    expect(((await listMySets(deps(owner).d)) as { data: { creating: boolean }[] }).data[0]?.creating).toBe(true);
    jobList = [];
  });
  it("작업 읽기 실패는 오류", async () => {
    const { d } = deps(owner);
    d.jobs.listMine = async () => err("x");
    expect((await listMySets(d)).ok).toBe(false);
  });
  it("로그인하지 않으면 거부", async () => {
    expect((await listMySets(deps(null).d)).ok).toBe(false);
  });
  it("읽기 실패는 Result 오류", async () => {
    const { d } = deps(owner);
    d.catalog.listSubjects = async () => { throw new Error("db"); };
    expect((await listMySets(d)).ok).toBe(false);
  });
});

describe("세트 삭제", () => {
  it("세트의 문항 id 로 기록 없는 것만 지우고 남은 수를 알린다", async () => {
    const { d, calls } = deps(owner, async () => ok(2));
    expect(await deleteMySet(d, { setId: "s1" })).toEqual({ ok: true, data: { deleted: 2, kept: 1 } });
    expect(calls).toEqual([["q1", "q2", "q3"]]);
  });
  it("내 세트가 아니면 지우기를 부르지 않는다", async () => {
    const { d, calls } = deps(owner);
    expect((await deleteMySet(d, { setId: "x" })).ok).toBe(false);
    expect((await deleteMySet(d, { setId: "" })).ok).toBe(false);
    expect((await deleteMySet(deps(null).d, { setId: "s1" })).ok).toBe(false);
    expect(calls).toEqual([]);
  });
  it("삭제 함수 오류는 그대로 돌려준다", async () => {
    const { d } = deps(owner, async () => err("not_owner"));
    expect(await deleteMySet(d, { setId: "s1" })).toEqual({ ok: false, error: "not_owner" });
  });
  it("결과 종류와 확인·결과 문구(ko/en)", () => {
    expect(deleteOutcome({ deleted: 3, kept: 0 })).toBe("all");
    expect(deleteOutcome({ deleted: 2, kept: 1 })).toBe("partial");
    expect(deleteOutcome({ deleted: 0, kept: 3 })).toBe("none");
    expect(t("ko", "authoring.mySets.confirm_delete", { title: "A" })).toContain("지워지지 않고");
    expect(t("en", "authoring.mySets.confirm_delete", { title: "A" })).toContain("'A'");
    expect(t("ko", "authoring.mySets.deleted_partial", { n: 2, kept: 1 })).toBe("문항 2개를 지웠어요. 풀이에 쓰인 1개는 남겨 뒀어요.");
  });
});
