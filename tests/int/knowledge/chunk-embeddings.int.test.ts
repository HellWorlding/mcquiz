/** 임베딩 열(halfvec(3072)): 대기 조회 → 저장 → 하이브리드 검색 순위. 열 타입이 바뀌어도 검색 순위가 그대로여야 한다 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chunkRepo } from "@/contexts/knowledge/infrastructure/supabase/chunk.repo";
import { toVectorLiteral } from "@/contexts/knowledge/domain/embedding";
import { serviceDb, tempSubject } from "../helpers";

const DIMS = 3072;
/** 축 i 와 j 사이를 섞은 단위 벡터 */
function vec(i: number, j: number, w: number): number[] {
  const v = new Array<number>(DIMS).fill(0);
  v[i] = Math.sqrt(1 - w * w);
  v[j] = w;
  return v;
}

describe("chunks.embedding (halfvec)", () => {
  const svc = serviceDb();
  const repo = chunkRepo(svc);
  let subj: Awaited<ReturnType<typeof tempSubject>>;
  let sourceId = "";

  beforeAll(async () => {
    subj = await tempSubject();
    const { data, error } = await svc.schema("knowledge").from("sources").insert({ subject_id: subj.id, title: "자료", content: "x", kind: "note" }).select("id").single();
    if (error) throw error;
    sourceId = data.id;
    await repo.insertMany([0, 1, 2].map((ord) => ({ sourceId, subjectId: subj.id, unitId: null, ord, page: null, heading: null, content: `조각 ${ord}` })));
  });
  afterAll(async () => void (await subj.cleanup()));

  it("대기 조회 → 저장 → 대기 0, 검색은 질의와 가까운 순", async () => {
    const pending = await repo.listPending({ subjectId: subj.id }, "m", false);
    expect(pending).toHaveLength(3);
    expect(await repo.hasEmbeddings(subj.id)).toBe(false);
    const sorted = [...pending].sort((a, b) => a.ord - b.ord);
    // 조각 0: 축 0, 조각 1: 축 0~1 사이, 조각 2: 축 5
    await repo.saveEmbeddings(sorted, [toVectorLiteral(vec(0, 1, 0)), toVectorLiteral(vec(0, 1, 0.6)), toVectorLiteral(vec(5, 6, 0))], "m", new Date().toISOString());
    expect(await repo.hasEmbeddings(subj.id)).toBe(true);
    expect(await repo.listPending({ subjectId: subj.id }, "m", false)).toHaveLength(0);
    expect(await repo.countBySubject(subj.id, "m")).toBe(3);

    const hits = await repo.hybridSearch({ subjectId: subj.id, embedding: toVectorLiteral(vec(0, 1, 0.2)), tokens: [], unitIds: null, limit: 3 });
    expect(hits.map((h) => h.ord)).toEqual([0, 1, 2]);
  });
});
