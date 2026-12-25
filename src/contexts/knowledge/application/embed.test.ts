import { describe, expect, it } from "vitest";
import { embedPending, SAVE_BATCH } from "./embed";
import { admin, makeFakeDeps } from "./fakes.test-util";

function setup(count: number) {
  const f = makeFakeDeps(admin, { embeddings: true });
  const saves: string[][] = [];
  const inner = f.deps.chunks.saveEmbeddings;
  f.deps.chunks.saveEmbeddings = async (rows, vectors, model, atIso) => {
    saves.push(rows.map((r) => r.content));
    await inner(rows, vectors, model, atIso);
  };
  return { ...f, saves, ready: f.deps.chunks.insertMany(Array.from({ length: count }, (_, i) => ({ sourceId: "s", subjectId: "S", unitId: null, ord: i + 1, page: null, heading: null, content: `c${i}` }))) };
}

describe("embedPending 저장 나누기", () => {
  it(`API 는 64개씩 부르고, 저장은 ${SAVE_BATCH}개씩 순서대로 나눠 한다`, async () => {
    const f = setup(70);
    await f.ready;
    const apiSizes: number[] = [];
    const embed = f.deps.embeddings!.embed;
    f.deps.embeddings!.embed = async (texts, o) => { apiSizes.push(texts.length); return embed(texts, o); };
    expect(await embedPending(f.deps, { sourceId: "s" })).toEqual({ total: 70, done: 70, skipped: false, failed: null });
    expect(apiSizes).toEqual([64, 6]);
    expect(f.saves).toHaveLength(Math.ceil(64 / SAVE_BATCH) + Math.ceil(6 / SAVE_BATCH));
    expect(f.saves.every((s) => s.length <= SAVE_BATCH)).toBe(true);
    expect(f.saves.flat()).toEqual(Array.from({ length: 70 }, (_, i) => `c${i}`));
    expect([...f.st.chunks.values()].every((c) => c.embedding !== null && c.model === "fake-model")).toBe(true);
  });

  it("벡터는 같은 조각과 짝을 지어 저장된다", async () => {
    const f = setup(9);
    await f.ready;
    f.deps.embeddings!.embed = async (texts) => texts.map((_, i) => [i]);
    await embedPending(f.deps, { sourceId: "s" });
    const byOrd = [...f.st.chunks.values()].sort((a, b) => a.ord - b.ord);
    expect(byOrd.map((c) => c.embedding)).toEqual(Array.from({ length: 9 }, (_, i) => `[${i}]`));
  });

  it("저장 도중 실패하면 failed 와 함께 실제 저장한 개수를 돌려주고, 앞서 저장한 조각은 남으며 다시 부르면 나머지만 한다", async () => {
    const f = setup(10);
    await f.ready;
    const inner = f.deps.chunks.saveEmbeddings;
    let calls = 0;
    f.deps.chunks.saveEmbeddings = async (...a) => { if (++calls === 2) throw new Error("statement timeout"); await inner(...a); };
    expect(await embedPending(f.deps, { sourceId: "s" })).toEqual({ total: 10, done: SAVE_BATCH, skipped: false, failed: "statement timeout" });
    expect(calls).toBe(2);
    const embedded = [...f.st.chunks.values()].filter((c) => c.embedding !== null).map((c) => c.ord).sort((a, b) => a - b);
    expect(embedded).toEqual(Array.from({ length: SAVE_BATCH }, (_, i) => i + 1));
    f.deps.chunks.saveEmbeddings = inner;
    expect(await embedPending(f.deps, { sourceId: "s" })).toEqual({ total: 10 - SAVE_BATCH, done: 10 - SAVE_BATCH, skipped: false, failed: null });
  });

  it("조각 목록을 읽다가 실패하면 0/0 과 사유", async () => {
    const f = setup(3);
    await f.ready;
    f.deps.chunks.listPending = async () => { throw new Error("db down"); };
    expect(await embedPending(f.deps, { sourceId: "s" })).toEqual({ total: 0, done: 0, skipped: false, failed: "db down" });
  });
});
