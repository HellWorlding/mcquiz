import type { CurrentUser } from "@/contexts/access";
import type { QuestionSet, Subject } from "@/contexts/catalog";
import { err, ok, type Result } from "@/shared/result";
import type { JobView } from "./ports";

/** 내 문항 세트 목록(W3)용 포트와 use case. 개인 과목·문항은 catalog 의 함수로만 읽고 지운다(RLS 가 소유자만 보이게 한다). */

export type MySetsDeps = {
  user: CurrentUser | null;
  /** catalog 공개 API 의 읽기: 읽을 수 있는 과목 / 과목의 세트(문항 수 포함) / 세트의 문항 id */
  catalog: {
    listSubjects(): Promise<Subject[]>;
    listSets(subjectId: string): Promise<Result<QuestionSet[]>>;
    setQuestionIds(setId: string): Promise<string[]>;
  };
  /** 내 작업 읽기(authoring JobRepo.listMine). 진행 중(queued·running)인 작업의 개인 과목 표시에 쓴다 */
  jobs: { listMine(limit: number): Promise<Result<JobView[]>> };
  /** catalog.delete_unrecorded_questions: 풀이 기록 없는 문항만 지우고 지운 수를 돌려준다 */
  personal: { deleteUnrecorded(questionIds: string[]): Promise<Result<number>> };
};

/** 세트 배지: 지금은 "완료"만. 공개 요청 중·공개됨·반려됨은 공개 요청 조각(23번)에서 더한다 */
export type MySetStatus = "done";
export type MySet = { id: string; title: string; questionCount: number; createdAt: string; status: MySetStatus };
/** creating: 이 과목으로 가는 작업(queued·running)이 있다. 작업은 세트가 아니라 개인 과목을 가리키므로 과목 단위로 보인다 */
export type MySubject = { id: string; name: string; creating: boolean; sets: MySet[] };

const NOT_SIGNED_IN = "로그인이 필요합니다";
const NOT_FOUND = "세트를 찾을 수 없습니다";

/** 내 개인 과목과 그 세트. 문항이 모두 지워진 세트는 보이지 않는다 */
export async function listMySets(deps: MySetsDeps): Promise<Result<MySubject[]>> {
  const user = deps.user;
  if (!user) return err(NOT_SIGNED_IN);
  try {
    const mine = (await deps.catalog.listSubjects()).filter((s) => s.visibility === "personal" && s.ownerId === user.id);
    const jobs = await deps.jobs.listMine(20);
    if (!jobs.ok) return jobs;
    const creatingIds = new Set(jobs.data.filter((j) => (j.status === "queued" || j.status === "running") && j.subjectId).map((j) => j.subjectId));
    const out: MySubject[] = [];
    for (const s of mine) {
      const listed = await deps.catalog.listSets(s.id);
      if (!listed.ok) return err(`내 세트를 불러오지 못했습니다: ${listed.error}`);
      const sets = listed.data
        .filter((x) => (x.questionCount ?? 0) > 0)
        .map((x): MySet => ({ id: x.id, title: x.title, questionCount: x.questionCount ?? 0, createdAt: x.createdAt, status: "done" }));
      out.push({ id: s.id, name: s.name, creating: creatingIds.has(s.id), sets });
    }
    return ok(out);
  } catch {
    return err("내 세트를 불러오지 못했습니다");
  }
}

export type DeleteMySetOutput = { deleted: number; kept: number };

/** 세트 삭제 = 그 세트 문항 중 풀이 기록 없는 것만 지움. 기록 있는 문항은 남는다(kept) */
export async function deleteMySet(deps: MySetsDeps, input: { setId: string }): Promise<Result<DeleteMySetOutput>> {
  if (!deps.user) return err(NOT_SIGNED_IN);
  if (!input || typeof input.setId !== "string" || input.setId === "") return err(NOT_FOUND);
  const listed = await listMySets(deps);
  if (!listed.ok) return listed;
  if (!listed.data.some((s) => s.sets.some((x) => x.id === input.setId))) return err(NOT_FOUND);
  try {
    const ids = await deps.catalog.setQuestionIds(input.setId);
    if (ids.length === 0) return err(NOT_FOUND);
    const r = await deps.personal.deleteUnrecorded(ids);
    if (!r.ok) return r;
    return ok({ deleted: r.data, kept: Math.max(0, ids.length - r.data) });
  } catch {
    return err("세트를 지우지 못했습니다");
  }
}

/** 삭제 결과를 화면 문구 종류로: 전부 지움 / 일부는 기록이 있어 남음 / 하나도 못 지움 */
export function deleteOutcome(o: DeleteMySetOutput): "all" | "partial" | "none" {
  if (o.kept === 0) return "all";
  return o.deleted === 0 ? "none" : "partial";
}
