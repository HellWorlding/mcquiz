/** application 테스트용 인메모리 가짜 포트 (조각 12) */
import type { CurrentUser } from "@/contexts/access";
import { err, ok, type Result } from "@/shared/result";
import { decideAdmission, DEFAULT_LIMITS } from "../domain/limits";
import type { UserJobStatus } from "../domain/job";
import type {
  AdmitInput, AuthoringDeps, EvidenceChunk, JobItemInput, JobView, ModelCall, PersonalQuestionsInput, SourceQuestion,
} from "./ports";

export const owner: CurrentUser = { id: "u1", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

const FINAL = new Set<UserJobStatus>(["done", "failed", "cancelled"]);

/** 주입한 응답을 순서대로 돌려준다. 다 쓰면 err */
function sequence<T>(responses: Result<T>[]) {
  const calls: unknown[] = [];
  let i = 0;
  const next = (input: unknown): Result<T> => {
    calls.push(input);
    return responses[i++] ?? err("가짜 응답이 모자랍니다");
  };
  return { calls, next };
}

export type FakeOptions = {
  now?: Date;
  user?: CurrentUser | null;
  generate?: Result<ModelCall>[];
  judge?: Result<ModelCall>[];
  questions?: SourceQuestion[];
  prompts?: Record<string, string[]>; // 과목 id → 질문문
  evidence?: EvidenceChunk[];
  recorded?: string[];
  breakerOn?: boolean;
  /** 이미 쓴 월 사용액 등 한도 판단 입력 덮어쓰기 */
  usage?: { monthSpentUsd?: number; monthReservedUsd?: number; globalMonthSpentUsd?: number; globalMonthReservedUsd?: number; dailyCount?: number };
};

export function fakeAuthoring(opts: FakeOptions = {}) {
  let t = (opts.now ?? new Date("2026-12-09T00:00:00Z")).getTime();
  let seq = 0;
  const gen = sequence(opts.generate ?? []);
  const jud = sequence(opts.judge ?? []);
  const notified: { setId: string; ownerIdHash: string; title: string }[] = [];
  const jobs = new Map<string, JobView & { owner: string; key: string; spent: number; reserved: number }>();
  const ledger = new Map<string, number>(); // `${job}|${step}|${attempt}|${seq}` → 금액
  const subjects = new Map<string, string>(); // base → personal
  const personalQuestions = new Map<string, { subjectId: string; prompt: string }>();
  const sets = new Map<string, string>(); // `${subjectId}|${title}` → setId
  const recorded = new Set(opts.recorded ?? []);
  const usage = opts.usage ?? {};

  const admit = async (i: AdmitInput) => {
    const existing = [...jobs.values()].find((j) => j.owner === i.owner && j.key === i.idempotencyKey);
    if (existing) return { ok: true as const, data: { jobId: existing.id, status: existing.status, reused: true } };
    const mine = [...jobs.values()].filter((j) => j.owner === i.owner);
    const verdict = decideAdmission({
      monthSpentUsd: (usage.monthSpentUsd ?? 0) + mine.reduce((a, j) => a + j.spent, 0),
      monthReservedUsd: (usage.monthReservedUsd ?? 0) + mine.filter((j) => j.status === "queued" || j.status === "running").reduce((a, j) => a + j.reserved, 0),
      requestMaxUsd: i.maxUsd,
      userMonthCapUsd: DEFAULT_LIMITS.userMonthCapUsd,
      globalMonthSpentUsd: (usage.globalMonthSpentUsd ?? 0) + [...jobs.values()].reduce((a, j) => a + j.spent, 0),
      globalMonthReservedUsd: usage.globalMonthReservedUsd ?? 0,
      globalMonthCapUsd: DEFAULT_LIMITS.globalMonthCapUsd,
      dailyCount: (usage.dailyCount ?? 0) + mine.length,
      dailyCap: i.kind === "variant" ? DEFAULT_LIMITS.dailyVariantCap : DEFAULT_LIMITS.dailyUploadCap,
      breakerOn: opts.breakerOn ?? false,
      runningJobs: mine.filter((j) => j.status === "queued" || j.status === "running").length,
    });
    if (!verdict.ok) return verdict;
    const id = `job-${++seq}`;
    jobs.set(id, { id, kind: i.kind, status: "queued", errorCode: null, estimatedUsd: i.estimatedUsd, createdAt: new Date(t).toISOString(), items: [], owner: i.owner, key: i.idempotencyKey, spent: 0, reserved: i.maxUsd });
    return { ok: true as const, data: { jobId: id, status: "queued" as UserJobStatus, reused: false } };
  };
  const job = (o: string, id: string) => { const j = jobs.get(id); return j && j.owner === o ? j : undefined; };
  const view = (j: NonNullable<ReturnType<typeof job>>): JobView => ({ id: j.id, kind: j.kind, status: j.status, errorCode: j.errorCode, estimatedUsd: j.estimatedUsd, createdAt: j.createdAt, items: j.items });

  const deps: AuthoringDeps = {
    user: opts.user === undefined ? owner : opts.user,
    models: { generate: "gen-model", judge: "judge-model" },
    prices: { generate: { inputPer1M: 1, outputPer1M: 4 }, judge: { inputPer1M: 0.5, outputPer1M: 2 } },
    limits: { ...DEFAULT_LIMITS },
    clock: { now: () => new Date(t) },
    generation: { generateVariants: async (input) => gen.next(input) },
    judge: { judge: async (input) => jud.next(input) },
    jobs: {
      admit,
      start: async (o, id) => { const j = job(o, id); if (!j) return err("작업을 찾을 수 없습니다"); j.status = "running"; return ok(undefined); },
      recordCost: async (o, id, c) => {
        const j = job(o, id);
        if (!j) return err("작업을 찾을 수 없습니다");
        const key = `${id}|${c.step}|${c.attempt}|${c.seq}`;
        const prior = ledger.get(key);
        if (prior !== undefined) return ok(prior); // 멱등: 마감 뒤에도 기존 금액
        if (FINAL.has(j.status)) return err("job_finished");
        const amount = Math.round(c.inputTokens * c.unitInputUsdPer1M + c.outputTokens * c.unitOutputUsdPer1M) / 1e6;
        ledger.set(key, amount);
        j.spent += amount;
        return ok(amount);
      },
      finish: async (o, id, status, errorCode) => { const j = job(o, id); if (!j) return err("작업을 찾을 수 없습니다"); if (FINAL.has(j.status)) return ok(undefined); /* 마감 뒤 상태는 바뀌지 않는다 */ j.status = status; j.errorCode = errorCode ?? null; return ok(undefined); },
      addItems: async (id, items: JobItemInput[]) => { const j = jobs.get(id); if (!j) return err("작업을 찾을 수 없습니다"); j.items.push(...items); return ok(undefined); },
      listMine: async (o, limit) => ok([...jobs.values()].filter((j) => j.owner === o).slice(-limit).reverse().map(view)),
      getMine: async (o, id) => { const j = job(o, id); return ok(j ? view(j) : null); },
    },
    personal: {
      ensurePersonalSubject: async (base) => {
        if (!deps.user) return err("로그인이 필요합니다");
        if (!subjects.has(base)) subjects.set(base, `personal-${base}`);
        return ok(subjects.get(base)!);
      },
      addPersonalQuestions: async (input: PersonalQuestionsInput) => {
        if (![...subjects.values()].includes(input.subjectId)) return err("개인 과목이 아닙니다");
        const key = `${input.subjectId}|${input.setTitle}`;
        if (!sets.has(key)) sets.set(key, `set-${sets.size + 1}`);
        const inserted: string[] = [];
        const skipped: { index: number; reason: string; field?: string }[] = [];
        input.items.forEach((q, index) => {
          if ([...personalQuestions.values()].some((p) => p.subjectId === input.subjectId && p.prompt === q.prompt)) { skipped.push({ index, reason: "중복 문항", field: "prompt" }); return; }
          const id = `pq-${personalQuestions.size + 1}`;
          personalQuestions.set(id, { subjectId: input.subjectId, prompt: q.prompt });
          inserted.push(id);
        });
        return ok({ setId: sets.get(key)!, inserted, skipped });
      },
      deleteUnrecorded: async (ids) => {
        let n = 0;
        for (const id of ids) if (personalQuestions.has(id) && !recorded.has(id)) { personalQuestions.delete(id); n++; }
        return ok(n);
      },
    },
    questions: {
      getQuestions: async (ids) => ok((opts.questions ?? []).filter((q) => ids.includes(q.id))),
      promptsInSubject: async (sid) => ok([...(opts.prompts?.[sid] ?? []), ...[...personalQuestions.values()].filter((p) => p.subjectId === sid).map((p) => p.prompt)]),
    },
    evidence: { evidenceFor: async (_q, limit) => ok((opts.evidence ?? []).slice(0, limit)) },
    records: { hasRecords: async (ids) => ok(Object.fromEntries(ids.map((id) => [id, recorded.has(id)]))) },
    notifier: { publishRequested: async (p) => { notified.push(p); } },
  };
  return { deps, notified, generateCalls: gen.calls, judgeCalls: jud.calls, jobs, personalQuestions, advance: (ms: number) => { t += ms; } };
}
