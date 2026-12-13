/** 인쇄 전에 지연 로딩 그림을 모두 불러온다 (화면 밖 그림이 인쇄물에 빈칸으로 나오지 않게). DOM 에는 이 모양만 요구한다 */
export type PrintImg = {
  loading: string;
  complete: boolean;
  addEventListener(type: "load" | "error", fn: () => void, opts?: { once: boolean }): void;
};

/** 모든 그림을 즉시 로딩으로 바꾸고, 다 불러오거나 시간이 다 될 때까지(기본 8초) 기다린다. 실패한 그림이 인쇄를 막지는 않는다 */
export async function loadAllImages(imgs: Iterable<PrintImg>, timeoutMs = 8000): Promise<void> {
  const list = [...imgs];
  for (const img of list) img.loading = "eager";
  const waits = list
    .filter((img) => !img.complete)
    .map((img) => new Promise<void>((resolve) => {
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => resolve(), { once: true });
    }));
  if (waits.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(waits), new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
  clearTimeout(timer);
}
