/** application 테스트용 인메모리 가짜 포트 (조각 12) */
import { createHash } from "node:crypto";
import type { CurrentUser } from "@/contexts/access";
import { err, ok } from "@/shared/result";
import { checkPublishable } from "../domain/publish-rules";
import { decideAdmission, DEFAULT_LIMITS } from "../domain/limits";
import type { UserJobStatus } from "../domain/job";
import type {
  AdmitInput, AuthoringDeps, EvidenceChunk, JobItemInput, JobView, ModelResult, PersonalQuestionsInput, PublishDeps, PublishQuestion, PublishRequest, SourceQuestion,
} from "./ports";

export const owner: CurrentUser = { id: "u1", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };

const FINAL = new Set<UserJobStatus>(["done", "failed", "cancelled"]);

/** 주입한 응답을 순서대로 돌려준다. 다 쓰면 err */
function sequence<T>(responses: T[]) {
  const calls: unknown[] = [];
  let i = 0;
  const next = (input: unknown): T | { ok: false; error: string } => {
    calls.push(input);
    return responses[i++] ?? { ok: false, error: "가짜 응답이 모자랍니다" };
  };
  return { calls, next };
}

export type FakeOptions = {
  now?: Date;
  user?: CurrentUser | null;
  generate?: ModelResult[];
  judge?: ModelResult[];
  questions?: SourceQuestion[];
  prompts?: Record<string, string[]>; // 과목 id → 질문문
  evidence?: EvidenceChunk[];
  recorded?: string[];
  breakerOn?: boolean;
  /** 관리자인 소유자 id (opts.user 가 관리자면 그 id 도 관리자) */
  admins?: string[];
  /** 이미 쓴 월 사용액 등 한도 판단 입력 덮어쓰기 */
  usage?: { monthSpentUsd?: number; monthReservedUsd?: number; globalMonthSpentUsd?: number; globalMonthReservedUsd?: number; dailyCount?: number };
};

export function fakeAuthoring(opts: FakeOptions = {}) {
  let t = (opts.now ?? new Date("2026-12-09T00:00:00Z")).getTime();
  let seq = 0;
  let qSeq = 0;
  const gen = sequence(opts.generate ?? []);
  const jud = sequence(opts.judge ?? []);
  const notified: { setId: string; ownerIdHash: string; title: string }[] = [];
  const jobs = new Map<string, JobView & { owner: string; key: string; reserved: number }>();
  const ledger = new Map<string, number>(); // `${job}|${step}|${attempt}|${seq}` → 금액
  const subjects = new Map<string, string>(); // base → personal
  const personalQuestions = new Map<string, { subjectId: string; prompt: string }>();
  const sets = new Map<string, string>(); // `${subjectId}|${title}` → setId
  const recorded = new Set(opts.recorded ?? []);
  const usage = opts.usage ?? {};

  const isAdmin = (id: string) => (opts.admins ?? []).includes(id) || (opts.user?.id === id && opts.user.isAdmin);
  const active = (j: { status: UserJobStatus }) => j.status === "queued" || j.status === "running";
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  const admit = async (i: AdmitInput) => {
    const existing = [...jobs.values()].find((j) => j.owner === i.owner && j.key === i.idempotencyKey);
    if (existing) return { ok: true as const, data: { jobId: existing.id, status: existing.status, reused: true } };
    const mine = [...jobs.values()].filter((j) => j.owner === i.owner);
    const verdict = decideAdmission({
      monthSpentUsd: (usage.monthSpentUsd ?? 0) + mine.reduce((a, j) => a + j.spentUsd, 0),
      monthReservedUsd: (usage.monthReservedUsd ?? 0) + mine.filter(active).reduce((a, j) => a + j.reserved, 0),
      requestMaxUsd: i.maxUsd,
      userMonthCapUsd: isAdmin(i.owner) ? DEFAULT_LIMITS.adminMonthCapUsd : DEFAULT_LIMITS.userMonthCapUsd,
      globalMonthSpentUsd: (usage.globalMonthSpentUsd ?? 0) + [...jobs.values()].reduce((a, j) => a + j.spentUsd, 0),
      globalMonthReservedUsd: (usage.globalMonthReservedUsd ?? 0) + [...jobs.values()].filter(active).reduce((a, j) => a + j.reserved, 0),
      globalMonthCapUsd: DEFAULT_LIMITS.globalMonthCapUsd,
      dailyCount: (usage.dailyCount ?? 0) + mine.filter((j) => j.kind === i.kind && day(Date.parse(j.createdAt)) === day(t)).length,
      dailyCap: i.kind === "variant" ? DEFAULT_LIMITS.dailyVariantCap : DEFAULT_LIMITS.dailyUploadCap,
      breakerOn: opts.breakerOn ?? false,
      runningJobs: mine.filter(active).length,
    });
    if (!verdict.ok) return verdict;
    const id = `job-${++seq}`;
    jobs.set(id, { id, kind: i.kind, status: "queued", errorCode: null, estimatedUsd: i.estimatedUsd, createdAt: new Date(t).toISOString(), items: [], owner: i.owner, key: i.idempotencyKey, spentUsd: 0, reserved: i.maxUsd });
    return { ok: true as const, data: { jobId: id, status: "queued" as UserJobStatus, reused: false } };
  };
  const job = (o: string, id: string) => { const j = jobs.get(id); return j && j.owner === o ? j : undefined; };
  const view = (j: NonNullable<ReturnType<typeof job>>): JobView => ({ id: j.id, kind: j.kind, status: j.status, errorCode: j.errorCode, estimatedUsd: j.estimatedUsd, spentUsd: j.spentUsd, createdAt: j.createdAt, items: j.items });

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
      start: async (o, id) => { const j = job(o, id); if (!j) return err("작업을 찾을 수 없습니다"); if (FINAL.has(j.status)) return err("job_finished"); j.status = "running"; return ok(undefined); },
      recordCost: async (o, id, c) => {
        const j = job(o, id);
        if (!j) return err("작업을 찾을 수 없습니다");
        const key = `${id}|${c.step}|${c.attempt}|${c.seq}`;
        const prior = ledger.get(key);
        if (prior !== undefined) return ok(prior); // 멱등: 마감 뒤에도 기존 금액
        if (FINAL.has(j.status)) return err("job_finished");
        const amount = Math.round(c.inputTokens * c.unitInputUsdPer1M + c.outputTokens * c.unitOutputUsdPer1M) / 1e6;
        ledger.set(key, amount);
        j.spentUsd += amount;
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
          const id = `pq-${++qSeq}`;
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

export const admin: CurrentUser = { id: "admin1", email: "a@x", displayName: null, isAdmin: true, aiLimit: null };

export type FakePublishOptions = {
  user?: CurrentUser | null;
  /** 세트 id → 소유자·제목·문항 (개인 세트) */
  sets?: Record<string, { owner: string; title: string; questions: PublishQuestion[] }>;
  /** 공개 과목 id → 이미 있는 질문문 */
  existing?: Record<string, string[]>;
  notifyFails?: boolean;
  /** 과목 id → 종류(기본 public) */
  subjects?: Record<string, "public" | "personal" | "exam_only">;
  /** 승인 함수가 이 코드로 실패하게 한다 (실패 시 아무것도 바뀌지 않아야 한다) */
  approveFails?: string;
};

/** 공개 요청 포트의 인메모리 가짜 (조각 21). 세트 본문은 소유자 또는 (대기 요청 + 관리자) 에게만 보인다 */
const md5 = (t: string) => createHash("md5").update(t).digest("hex");
/** 내용 해시 흉내: 질문·선지·정답·해설·힌트·난이도·태그를 이어 붙인 문자열(공백 압축·소문자) */
const hashOf = (qs: PublishQuestion[]) => md5(JSON.stringify(qs.map((q) => [q.prompt, q.choices, q.correct, q.explanation, q.hint, q.difficulty, q.tags])).replace(/\s+/g, " ").toLowerCase());

export function fakePublish(opts: FakePublishOptions = {}) {
  const requests = new Map<string, PublishRequest>();
  const notified: { setId: string; ownerIdHash: string; title: string }[] = [];
  const imports: { subjectId: string; unitPath: string[]; title: string; sourceFilename: null; questions: PublishQuestion[] }[] = [];
  const published = new Map<string, Set<string>>(Object.entries(opts.existing ?? {}).map(([k, v]) => [k, new Set(v)]));
  const approveCalls: { requestId: string; subjectId: string; unitPath: string[]; title: string; memo: string | null }[] = [];
  let n = 0;
  const build = (user: CurrentUser | null): PublishDeps => ({
    user,
    clock: { now: () => new Date("2026-12-10T00:00:00Z") },
    requests: {
      create: async (setId, ownerId) => {
        if (opts.sets?.[setId]?.owner !== ownerId) return err("not_owner");
        const mine = [...requests.values()].filter((r) => r.ownerId === ownerId && r.status === "pending");
        if (mine.some((r) => r.setId === setId)) return err("already_pending");
        if (mine.length >= 5) return err("pending_limit");
        const r: PublishRequest = { id: `req-${++n}`, setId, ownerId, status: "pending", requestedAt: "2026-12-10T00:00:00Z", reviewedAt: null, reviewedBy: null, reason: null, publishedSetId: null, contentHash: hashOf(opts.sets?.[setId]?.questions ?? []) };
        requests.set(r.id, r);
        return ok(r);
      },
      get: async (id) => ok(requests.get(id) ?? null),
      listPending: async () => ok([...requests.values()].filter((r) => r.status === "pending")),
      withdraw: async (id, ownerId) => {
        const r = requests.get(id);
        if (!r || r.ownerId !== ownerId || r.status !== "pending") return ok(false);
        r.status = "withdrawn";
        return ok(true);
      },
      review: async (id, v) => {
        const r = requests.get(id);
        if (!r || r.status !== "pending") return ok(false);
        Object.assign(r, { status: v.status, reviewedAt: v.reviewedAt, reviewedBy: v.reviewerId, reason: v.reason, publishedSetId: v.publishedSetId });
        return ok(true);
      },
    },
    sets: {
      ownSet: async (setId) => {
        const s = opts.sets?.[setId];
        return ok(s && s.owner === user?.id ? { title: s.title, questions: s.questions } : null);
      },
      pendingPreview: async (requestId) => {
        const r = requests.get(requestId);
        if (!r || r.status !== "pending" || !user?.isAdmin) return ok({ contentHash: null, questions: [] });
        return ok({ contentHash: r.contentHash, questions: opts.sets?.[r.setId]?.questions ?? [] });
      },
    },
    // DB 함수 approve_publish_request 의 동작을 흉내: 한 번에 검사하고 한 번에 반영(실패하면 아무것도 안 바뀐다)
    approval: {
      approve: async (i) => {
        approveCalls.push(i);
        if (opts.approveFails) return err(opts.approveFails);
        if (!user?.isAdmin) return err("admin_only");
        const r = requests.get(i.requestId);
        if (!r) return err("request_not_found");
        if (r.status !== "pending") return err("already_reviewed");
        const now = opts.sets?.[r.setId]?.questions ?? [];
        if (!r.contentHash || i.contentHash !== r.contentHash || hashOf(now) !== r.contentHash) return err("content_changed");
        const sub = opts.subjects?.[i.subjectId] ?? "public";
        if (sub === "personal") return err("subject_personal");
        if (sub === "exam_only") return err("subject_exam_only");
        const qs = opts.sets?.[r.setId]?.questions ?? [];
        const check = checkPublishable(qs);
        if (!check.ok) return err(check.code === "passage" ? "passage_set" : "source_quote_set");
        const have = published.get(i.subjectId) ?? new Set<string>();
        const norm = (p: string) => p.replace(/\s+/g, "").toLowerCase();
        const taken = new Set([...have].map(norm));
        const fresh = qs.filter((q) => (taken.has(norm(q.prompt)) ? false : (taken.add(norm(q.prompt)), true)));
        if (fresh.length === 0) return err("all_held");
        fresh.forEach((q) => have.add(q.prompt));
        published.set(i.subjectId, have);
        imports.push({ ...i, sourceFilename: null, questions: fresh });
        const setId = `pub-${imports.length}`;
        Object.assign(r, { status: "approved", reviewedAt: "2026-12-10T00:00:00Z", reviewedBy: user.id, reason: i.memo, publishedSetId: setId });
        return ok({ publishedSetId: setId, inserted: fresh.length, held: qs.length - fresh.length });
      },
    },
    notifier: { publishRequested: async (p) => { if (opts.notifyFails) throw new Error("webhook down"); notified.push(p); } },
  });
  /** as(user): 같은 저장 상태를 다른 세션(소유자·관리자·비관리자)으로 본다 */
  return { deps: build(opts.user === undefined ? owner : opts.user), requests, notified, imports, approveCalls, as: build };
}
