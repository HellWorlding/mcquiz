/**
 * 비동기 묶음 도우미 (순수, 외부 의존 없음).
 * DB 왕복을 줄이려고 동시에 보내되, 한 번에 너무 많이 보내지 않게 동시 개수를 제한한다 (2026-12-26 결정).
 */

/** 한 요청 안에서 DB 에 동시에 보내는 조회 수의 기본 상한 */
export const DB_CONCURRENCY = 4;

/** 배열을 size 개씩 자른다 (마지막 조각은 짧을 수 있다). size 가 1 보다 작으면 1 로 본다 */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const n = size >= 1 ? Math.floor(size) : 1;
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/**
 * items 를 fn 으로 바꾸되 동시에 최대 limit 개만 돌린다. 결과는 입력 순서 그대로.
 * 하나라도 실패하면 그 오류로 거부하고, 아직 시작하지 않은 항목은 시작하지 않는다(이미 시작한 것은 끝까지 돈다).
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const n = limit >= 1 ? Math.floor(limit) : 1;
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** 함수 하나를 받아 동시 실행 수를 제한한 채 돌리는 실행기. 같은 실행기를 지나는 호출은 모두 같은 상한을 나눠 쓴다 */
export type Limiter = <T>(fn: () => Promise<T>) => Promise<T>;

/**
 * 동시에 최대 limit 개만 돌리는 실행기를 만든다. 넘치는 호출은 들어온 순서대로 기다린다.
 * 실행기 안에서 같은 실행기를 다시 기다리면(중첩) 자리가 모자라 멈출 수 있으므로, 넘기는 fn 은 실행기를 거치지 않는 원래 조회만 부른다.
 */
export function createLimiter(limit: number): Limiter {
  const n = limit >= 1 ? Math.floor(limit) : 1;
  let running = 0;
  const queue: (() => void)[] = [];
  const release = () => {
    running--;
    queue.shift()?.();
  };
  return <T>(fn: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const start = () => {
        running++;
        let p: Promise<T>;
        try {
          p = fn();
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(resolve, reject).finally(release);
      };
      if (running < n) start();
      else queue.push(start);
    });
}

/** memoAsync 가 돌려주는 함수: 기억을 비우는 clear 가 붙어 있다 */
export type MemoAsync<A extends unknown[], R> = ((...args: A) => Promise<R>) & { clear(): void };

/**
 * 같은 인자의 호출을 한 번만 보내고 결과(진행 중인 약속 포함)를 함께 쓴다. 인자는 JSON 으로 비교한다.
 * 실패한 호출은 기억하지 않는다(다음 호출이 다시 보낸다). 결과가 배열 자체이면 호출마다 얕은 사본을 돌려줘 한쪽의 정렬·변경이 다른 쪽에 번지지 않게 한다.
 * 한계: 사본은 맨 바깥 배열만이다. Result 등 객체에 감싼 배열이나 배열 안의 객체는 호출한 쪽끼리 같은 것을 나눠 쓰므로 바꾸지 않는다.
 * 수명은 만든 쪽이 정한다: 요청당 한 번 만드는 객체(React cache) 안에서만 쓴다. 같은 자료를 쓰는 쪽은 쓴 뒤 clear() 로 비운다.
 */
export function memoAsync<A extends unknown[], R>(fn: (...args: A) => Promise<R>): MemoAsync<A, R> {
  const seen = new Map<string, Promise<R>>();
  const call = (...args: A) => {
    const key = JSON.stringify(args);
    let p = seen.get(key);
    if (!p) {
      try {
        p = fn(...args);
      } catch (e) {
        return Promise.reject(e);
      }
      const mine = p;
      seen.set(key, mine);
      mine.catch(() => {
        if (seen.get(key) === mine) seen.delete(key);
      });
    }
    return p.then((v) => (Array.isArray(v) ? ([...v] as R) : v));
  };
  return Object.assign(call, { clear: () => seen.clear() });
}
