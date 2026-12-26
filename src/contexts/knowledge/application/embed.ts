import { embeddingInput, toVectorLiteral, type EmbedProgress } from "../domain/embedding";
import type { KnowledgeDeps } from "./ports";

export type EmbedTarget = { subjectId: string } | { sourceId: string };
export type EmbedOptions = {
  /** 이 시간을 넘기면 진행 중인 요청도 끊고 거기까지 하고 돌아온다 (서버 액션·MCP 시간 제한). 0 또는 undefined 면 무제한 */
  budgetMs?: number;
  /** 마감 시각 (deps.now() 기준 ms). 여러 파일이 예산 하나를 나눠 쓸 때 준다. budgetMs 와 함께 주면 더 이른 쪽에서 끊는다 */
  deadline?: number;
  /** 이미 임베딩된 조각도 다시 */
  force?: boolean;
  onBatch?: (p: EmbedProgress) => void;
};

/** 임베딩 API 한 번에 보내는 조각 수 */
const BATCH = 64;
/**
 * 한 번에 저장하는 조각 수. 운영 DB(nano)는 문장 하나가 8초를 넘기면 끊는데, HNSW 인덱스 갱신이 행마다 무거워
 * 64개를 한 문장으로 upsert 하면 넘칠 수 있다. API 결과는 64개씩 받되 저장은 이만큼씩 나눠 차례로 한다.
 */
export const SAVE_BATCH = 4;

/**
 * K2. 임베딩이 없는(또는 모델이 다른) 조각을 찾아 임베딩을 채운다. 등록 직후(자료 하나)와 스크립트(과목 전체) 양쪽에서 쓴다.
 * 다시 부르면 남은 것만 이어서 한다. 임베딩 제공자가 없으면 skipped. 예외를 던지지 않는다.
 * 실패하면 failed 에 사유를 담고, total·done 은 그때까지의 실제 진행(저장에 성공한 조각 수)을 그대로 둔다.
 */
export async function embedPending(deps: KnowledgeDeps, target: EmbedTarget, opts: EmbedOptions = {}): Promise<EmbedProgress> {
  const t0 = deps.now().getTime();
  const end = Math.min(opts.budgetMs ? t0 + opts.budgetMs : Infinity, opts.deadline ?? Infinity);
  const provider = deps.embeddings;
  if (!provider) return { total: 0, done: 0, skipped: true, failed: null };
  // 실패해도 그때까지 실제로 저장한 개수를 돌려주도록 try 밖에 둔다 (목록을 읽기 전 실패면 0/0)
  let total = 0;
  let done = 0;
  try {
    const rows = await deps.chunks.listPending(target, provider.model, !!opts.force);
    total = rows.length;
    if (total === 0) return { total: 0, done: 0, skipped: false, failed: null };
    const titles = await deps.sources.titlesByIds([...new Set(rows.map((r) => r.sourceId))]);
    for (let i = 0; i < rows.length; i += BATCH) {
      const left = Number.isFinite(end) ? end - deps.now().getTime() : null;
      if (left !== null && left <= 0) break;
      const signal = left === null ? undefined : AbortSignal.timeout(Math.ceil(left));
      const batch = rows.slice(i, i + BATCH);
      let vectors: number[][];
      try {
        vectors = await provider.embed(batch.map((r) => embeddingInput(titles.get(r.sourceId) ?? "", r.heading, r.content)), { signal });
      } catch (e) {
        if (signal?.aborted) break; // 시간이 다 됐다: 실패가 아니라 남은 조각으로 돌려준다
        throw e;
      }
      const literals = vectors.map(toVectorLiteral);
      const atIso = deps.now().toISOString();
      for (let j = 0; j < batch.length; j += SAVE_BATCH) {
        const part = batch.slice(j, j + SAVE_BATCH);
        await deps.chunks.saveEmbeddings(part, literals.slice(j, j + SAVE_BATCH), provider.model, atIso);
        done += part.length;
      }
      opts.onBatch?.({ total, done, skipped: false, failed: null });
    }
    return { total, done, skipped: false, failed: null };
  } catch (e) {
    return { total, done, skipped: false, failed: e instanceof Error ? e.message : String(e) };
  }
}

/** 임베딩 현황 (스크립트 출력용): 전체 조각, 현재 모델로 임베딩된 조각 */
export async function embedStatus(deps: KnowledgeDeps, subjectId: string): Promise<{ model: string | null; total: number; embedded: number }> {
  const model = deps.embeddings?.model ?? null;
  const [total, embedded] = await Promise.all([deps.chunks.countBySubject(subjectId), model ? deps.chunks.countBySubject(subjectId, model) : Promise.resolve(0)]);
  return { model, total, embedded };
}
