import { describe, expect, it } from "vitest";
import { loadAllImages, type PrintImg } from "./print-images";

function fakeImg(complete: boolean): PrintImg & { fire: (t: "load" | "error") => void } {
  const ls: Partial<Record<string, () => void>> = {};
  return { loading: "lazy", complete, addEventListener: (t, fn) => { ls[t] = fn; }, fire: (t) => ls[t]?.() };
}

describe("loadAllImages", () => {
  it("모든 그림을 eager 로 바꾸고, 이미 불러온 그림만 있으면 바로 끝난다", async () => {
    const a = fakeImg(true);
    await loadAllImages([a]);
    expect(a.loading).toBe("eager");
  });
  it("아직 안 불러온 그림은 load·error 가 올 때까지 기다린다", async () => {
    const a = fakeImg(false);
    const b = fakeImg(false);
    let done = false;
    const p = loadAllImages([a, b]).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    a.fire("load");
    await Promise.resolve();
    expect(done).toBe(false);
    b.fire("error");
    await p;
    expect(done).toBe(true);
  });
  it("끝내 안 오면 시간이 지나 인쇄를 막지 않는다", async () => {
    const a = fakeImg(false);
    await loadAllImages([a], 10);
    expect(a.loading).toBe("eager");
  });
});
