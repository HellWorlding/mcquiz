import type { Db, Row } from "@/shared/db/types";
import { err, ok } from "@/shared/result";
import { admissionFailure, isAdmissionCode } from "../../domain/limits";
import type { UserJobKind, UserJobStatus } from "../../domain/job";
import type { JobItemInput, JobRepo, JobView } from "../../application/ports";

/**
 * 작업 저장소 (조각 13, D-039·D-042).
 * - 쓰기(admit·start·recordCost·finish·addItems): service_role 클라이언트. 한도 함수는 service_role 만 execute 하고,
 *   소유자는 호출자가 세션에서 확인한 id 를 p_owner 로 넘긴다. job_items 는 사용자 쓰기 권한이 없다.
 * - 읽기(listMine·getMine): 세션 클라이언트 + RLS(본인 행만). owner 조건은 두 번째 겹으로 같이 건다.
 * admin 은 처음 쓸 때 만든다(서비스 키가 없는 환경에서도 읽기는 동작하게).
 */

type JobRow = Pick<Row<"authoring", "jobs">, "id" | "kind" | "status" | "error_code" | "estimated_usd" | "final_usd" | "created_at" | "subject_id">;
type ItemRow = Pick<Row<"authoring", "job_items">, "id" | "slot" | "parent_question_id" | "question_id" | "verdict" | "reason_code" | "attempt">;
type LedgerRow = Pick<Row<"authoring", "cost_ledger">, "state" | "amount_usd">;
type JobWithChildren = JobRow & { job_items: ItemRow[] | null; cost_ledger: LedgerRow[] | null };

const JOB_SELECT = "id, kind, status, error_code, estimated_usd, final_usd, created_at, subject_id, job_items(id, slot, parent_question_id, question_id, verdict, reason_code, attempt), cost_ledger(state, amount_usd)";

/** 포트의 판정(pass/fail) ↔ DB 의 verdict. 모델 호출 실패 같은 'failed' 도 포트에서는 fail 로 읽힌다 */
export const toDbVerdict = (v: JobItemInput["verdict"]) => (v === "pass" ? "passed" : "rejected");
export const fromDbVerdict = (v: string): JobItemInput["verdict"] | null =>
  v === "passed" ? "pass" : v === "rejected" || v === "failed" ? "fail" : null;

const money = (n: unknown) => (n === null || n === undefined ? 0 : Number(n));

export function toJobView(r: JobWithChildren): JobView {
  const ledger = r.cost_ledger ?? [];
  const spent = r.final_usd !== null ? money(r.final_usd) : ledger.filter((l) => l.state === "final").reduce((a, l) => a + money(l.amount_usd), 0);
  const items = (r.job_items ?? [])
    .flatMap((i) => {
      const verdict = fromDbVerdict(i.verdict);
      if (!verdict) return []; // pending 은 아직 결과가 아니다
      return [{
        id: i.id,
        slot: i.slot,
        verdict,
        attempt: i.attempt,
        ...(i.parent_question_id ? { parentQuestionId: i.parent_question_id } : {}),
        ...(i.question_id ? { questionId: i.question_id } : {}),
        ...(i.reason_code ? { reasonCode: i.reason_code } : {}),
      }];
    })
    .sort((a, b) => a.slot - b.slot);
  return {
    id: r.id,
    kind: r.kind as UserJobKind,
    status: r.status as UserJobStatus,
    errorCode: r.error_code,
    estimatedUsd: money(r.estimated_usd),
    spentUsd: Math.round(spent * 1e6) / 1e6,
    createdAt: r.created_at,
    ...(r.subject_id ? { subjectId: r.subject_id } : {}),
    items,
  };
}

/** 42501(내 작업이 아님)은 가짜 구현과 같은 문장으로 */
const notMine = (code: string | undefined, message: string) => (code === "42501" ? "작업을 찾을 수 없습니다" : message);

const FINISHED = ["done", "failed", "cancelled"];

/** 쓰기 경계: 서비스 키가 없어 adminDb() 가 던져도 거부된 Promise 가 아니라 Result 실패로 돌려준다 */
async function guarded<T>(fn: () => Promise<T>, fail: (message: string) => T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    return fail(e instanceof Error && e.message ? e.message : "관리자 클라이언트를 만들 수 없습니다");
  }
}

/**
 * ownerId 는 세션 사용자 id 로 고정한다(게스트는 null → 쓰기는 전부 실패). 쓰기 메서드가 받는 owner 가 다르면
 * err("owner_mismatch"), admit 은 invalid_input. addItems 는 owner 인자가 없어 고정 id 로 작업 소유를 확인한다.
 */
export function jobRepo(db: Db, admin: () => Db, ownerId: string | null): JobRepo {
  const w = () => admin().schema("authoring");
  const r = () => db.schema("authoring");
  const repo: JobRepo = {
    async admit(i) {
      // 접수 앞에서 이 사용자의 끊긴 작업을 정리한다(service_role 전용 reap_stale_jobs, 소유자 id 는 세션 고정 값). 실패해도 접수는 계속한다:
      // admit_job 안에서 부르면 뒤 한도 예외로 정리가 되돌려지므로 별도 호출이다. 정리 대상이 아니면 admit_job 이 concurrent 로 거부한다.
      if (i.owner === ownerId) {
        try {
          await w().rpc("reap_stale_jobs", { p_owner: i.owner, p_grace_sec: 1800 });
        } catch {
          /* 정리 실패는 접수를 막지 않는다 */
        }
      }
      const { data, error } = await w().rpc("admit_job", {
        p_owner: i.owner,
        p_kind: i.kind,
        p_idempotency_key: i.idempotencyKey,
        p_params: (i.params ?? {}) as never,
        p_gen_model: i.genModel,
        p_judge_model: i.judgeModel,
        p_prompt_version: i.promptVersion,
        p_estimated_usd: i.estimatedUsd,
        p_max_usd: i.maxUsd,
        ...(i.subjectId ? { p_subject: i.subjectId } : {}),
      });
      if (error) {
        if (isAdmissionCode(error.message)) return admissionFailure(error.message);
        // invalid_settings(설정값을 믿을 수 없음)은 닫는다: 차단기와 같은 안내
        if (error.message === "invalid_settings") return admissionFailure("breaker");
        return admissionFailure("invalid_input");
      }
      const d = data as { job_id?: unknown; status?: unknown; reused?: unknown } | null;
      if (!d || typeof d.job_id !== "string") return admissionFailure("invalid_input");
      return { ok: true, data: { jobId: d.job_id, status: d.status as UserJobStatus, reused: d.reused === true } };
    },
    async start(owner, jobId) {
      const { error } = await w().rpc("start_job", { p_owner: owner, p_job: jobId });
      if (error) return err(notMine(error.code, error.message));
      // start_job 은 마감된 작업이면 아무것도 안 하고 정상 종료한다 → 포트 계약(job_finished)을 위해 상태를 다시 읽는다
      const { data, error: readError } = await w().from("jobs").select("status").eq("id", jobId).eq("owner_id", owner).maybeSingle();
      if (readError) return err(readError.message);
      return data && FINISHED.includes(data.status) ? err("job_finished") : ok(undefined);
    },
    async recordCost(owner, jobId, c) {
      const { data, error } = await w().rpc("record_cost", {
        p_owner: owner,
        p_job: jobId,
        p_step: c.step,
        p_attempt: c.attempt,
        p_seq: c.seq,
        p_model: c.model,
        p_input_tokens: c.inputTokens,
        p_output_tokens: c.outputTokens,
        p_unit_in: c.unitInputUsdPer1M,
        p_unit_out: c.unitOutputUsdPer1M,
      });
      if (error) return err(notMine(error.code, error.message));
      return ok(money(data));
    },
    async finish(owner, jobId, status, errorCode) {
      const { error } = await w().rpc("finish_job", { p_owner: owner, p_job: jobId, p_status: status, ...(errorCode ? { p_error_code: errorCode } : {}) });
      return error ? err(notMine(error.code, error.message)) : ok(undefined);
    },
    async addItems(jobId, items) {
      if (items.length === 0) return ok(undefined);
      // job_items 는 service_role 로 쓰므로 RLS 가 소유를 막아 주지 않는다 → 쓰기 전에 내 작업인지·열려 있는지 확인
      const { data: job, error: jobError } = await w().from("jobs").select("status").eq("id", jobId).eq("owner_id", ownerId ?? "").maybeSingle();
      if (jobError) return err(jobError.message);
      if (!job) return err("not_owner");
      if (FINISHED.includes(job.status)) return err("job_finished");
      const now = new Date().toISOString();
      const rows = items.map((i) => ({
        job_id: jobId,
        slot: i.slot,
        parent_question_id: i.parentQuestionId ?? null,
        question_id: i.questionId ?? null,
        verdict: toDbVerdict(i.verdict),
        reason_code: i.reasonCode ?? null,
        attempt: i.attempt,
        updated_at: now,
      }));
      // 같은 슬롯을 다시 기록하면(재시도) 마지막 결과로 덮는다
      const { error } = await w().from("job_items").upsert(rows, { onConflict: "job_id,slot" });
      return error ? err(error.message) : ok(undefined);
    },
    async listMine(owner, limit) {
      const { data, error } = await r().from("jobs").select(JOB_SELECT).eq("owner_id", owner).order("created_at", { ascending: false }).limit(limit);
      if (error) return err(error.message);
      return ok(((data ?? []) as unknown as JobWithChildren[]).map(toJobView));
    },
    async getMine(owner, jobId) {
      const { data, error } = await r().from("jobs").select(JOB_SELECT).eq("owner_id", owner).eq("id", jobId).maybeSingle();
      if (error) return err(error.message);
      return ok(data ? toJobView(data as unknown as JobWithChildren) : null);
    },
  };
  const mismatch = () => Promise.resolve(err("owner_mismatch"));
  // 쓰기 메서드는 admin 생성 실패까지 Result 로 감싼다. 읽기(listMine·getMine)는 세션 클라이언트라 그대로
  return {
    ...repo,
    admit: (i) => (i.owner !== ownerId ? Promise.resolve(admissionFailure("invalid_input")) : guarded(() => repo.admit(i), () => admissionFailure("breaker"))), // 쓸 수 없으면 닫는다: 차단기와 같은 안내
    start: (o, j) => (o !== ownerId ? mismatch() : guarded(() => repo.start(o, j), (m) => err(m))),
    recordCost: (o, j, c) => (o !== ownerId ? mismatch() : guarded(() => repo.recordCost(o, j, c), (m) => err(m))),
    finish: (o, j, s, e) => (o !== ownerId ? mismatch() : guarded(() => repo.finish(o, j, s, e), (m) => err(m))),
    addItems: (j, items) => (ownerId === null ? mismatch() : guarded(() => repo.addItems(j, items), (m) => err(m))),
  };
}
