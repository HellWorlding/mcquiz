import { describe, expect, it } from "vitest";
import { chunk, createLimiter, mapLimit, memoAsync } from "./async";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("chunk", () => {
  it("size 개씩 자르고 마지막은 짧다", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
  it("빈 배열은 빈 목록", () => {
    expect(chunk([], 200)).toEqual([]);
  });
  it("1 보다 작은 size 는 1 로 본다", () => {
    expect(chunk([1, 2], 0)).toEqual([[1], [2]]);
  });
});

describe("mapLimit", () => {
  it("동시에 limit 개를 넘지 않는다", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (x) => {
      running++;
      peak = Math.max(peak, running);
      await tick();
      running--;
      return x * 10;
    });
    expect(peak).toBe(4);
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  });
  it("늦게 끝난 것이 있어도 결과는 입력 순서", async () => {
    const out = await mapLimit([30, 10, 20], 3, async (ms, i) => {
      await new Promise((r) => setTimeout(r, ms));
      return i;
    });
    expect(out).toEqual([0, 1, 2]);
  });
  it("항목이 limit 보다 적으면 그만큼만 돌린다", async () => {
    let calls = 0;
    expect(await mapLimit(["a"], 4, async (s) => (calls++, s))).toEqual(["a"]);
    expect(calls).toBe(1);
  });
  it("빈 배열은 fn 을 부르지 않는다", async () => {
    let calls = 0;
    expect(await mapLimit([], 4, async () => calls++)).toEqual([]);
    expect(calls).toBe(0);
  });
  it("limit 이 1 보다 작거나 숫자가 아니면 하나씩 돈다", async () => {
    for (const limit of [0, -3, Number.NaN]) {
      let running = 0;
      let peak = 0;
      await mapLimit([1, 2, 3], limit, async () => {
        running++;
        peak = Math.max(peak, running);
        await tick();
        running--;
      });
      expect(peak).toBe(1);
    }
  });
  it("하나가 실패하면 그 오류로 거부하고 남은 항목은 시작하지 않는다", async () => {
    const started: number[] = [];
    await expect(
      mapLimit([1, 2, 3, 4, 5, 6], 2, async (x) => {
        started.push(x);
        await tick();
        if (x === 2) throw new Error("boom");
        return x;
      }),
    ).rejects.toThrow("boom");
    await tick();
    await tick();
    expect(started.length).toBeLessThan(6);
  });
});

describe("memoAsync", () => {
  it("같은 인자는 한 번만 부르고, 진행 중인 호출도 함께 쓴다", async () => {
    let calls = 0;
    const f = memoAsync(async (id: string) => {
      calls++;
      await tick();
      return { id };
    });
    const [a, b] = await Promise.all([f("s1"), f("s1")]);
    expect(await f("s1")).toEqual({ id: "s1" });
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });
  it("인자가 다르면 따로 부른다", async () => {
    let calls = 0;
    const f = memoAsync(async (id: string, n: number) => (calls++, `${id}:${n}`));
    expect(await f("a", 1)).toBe("a:1");
    expect(await f("a", 2)).toBe("a:2");
    expect(await f("b", 1)).toBe("b:1");
    expect(calls).toBe(3);
  });
  it("실패는 기억하지 않아 다음 호출이 다시 보낸다", async () => {
    let calls = 0;
    const f = memoAsync(async () => {
      calls++;
      if (calls === 1) throw new Error("일시 오류");
      return "ok";
    });
    await expect(f()).rejects.toThrow("일시 오류");
    expect(await f()).toBe("ok");
    expect(calls).toBe(2);
  });
  it("동기로 던지는 함수도 거부로 바꾼다", async () => {
    const f = memoAsync((() => {
      throw new Error("sync");
    }) as () => Promise<number>);
    await expect(f()).rejects.toThrow("sync");
  });
  it("배열 결과는 호출마다 사본이라 한쪽의 정렬이 다른 쪽에 번지지 않는다", async () => {
    const f = memoAsync(async () => [3, 1, 2]);
    const a = await f();
    a.sort();
    expect(await f()).toEqual([3, 1, 2]);
  });
  it("배열을 객체(Result)에 감싸면 사본을 만들지 않는다: 호출한 쪽끼리 같은 배열을 나눠 쓴다 (주석의 한계)", async () => {
    const f = memoAsync(async () => ({ ok: true as const, data: [3, 1, 2] }));
    const a = await f();
    const b = await f();
    expect(a.data).toBe(b.data);
  });
  it("clear() 뒤에는 다시 부른다", async () => {
    let calls = 0;
    const f = memoAsync(async () => ++calls);
    expect(await f()).toBe(1);
    expect(await f()).toBe(1);
    f.clear();
    expect(await f()).toBe(2);
  });
});

describe("createLimiter", () => {
  it("같은 실행기를 지나는 호출은 모두 합쳐 limit 개를 넘지 않고, 결과는 각 호출에 그대로 돌아간다", async () => {
    const limit = createLimiter(4);
    let running = 0;
    let peak = 0;
    const job = (x: number) =>
      limit(async () => {
        running++;
        peak = Math.max(peak, running);
        await tick();
        running--;
        return x;
      });
    // 서로 다른 곳에서 따로 보낸 호출(미리 읽기 3개 + 조각 4개)이 한 상한을 나눠 쓴다
    const a = Promise.all([job(1), job(2), job(3)]);
    const b = Promise.all([job(4), job(5), job(6), job(7)]);
    expect(await a).toEqual([1, 2, 3]);
    expect(await b).toEqual([4, 5, 6, 7]);
    expect(peak).toBe(4);
  });
  it("실패도 그 호출에만 돌아가고 자리를 돌려준다", async () => {
    const limit = createLimiter(1);
    await expect(limit(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(
      limit((() => {
        throw new Error("sync");
      }) as () => Promise<number>),
    ).rejects.toThrow("sync");
    expect(await limit(async () => "ok")).toBe("ok");
  });
  it("limit 이 1 보다 작으면 하나씩 돈다", async () => {
    const limit = createLimiter(0);
    let running = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3].map(() =>
        limit(async () => {
          running++;
          peak = Math.max(peak, running);
          await tick();
          running--;
        }),
      ),
    );
    expect(peak).toBe(1);
  });
});
