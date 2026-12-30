import { expect, request as apiRequest, type Page } from "@playwright/test";
import { E2E_BASE_URL, PASSWORD } from "./env";
import { serviceDb } from "./seed";

/** 과목의 키워드 주소 (주소 2/4): /learn/<모드>/<대분류 키워드 | etc>/<과목 키워드>. 시드 과목은 키워드를 DB 트리거가 채운다 */
export async function subjectPath(mode: string, subjectId: string): Promise<string> {
  const { data, error } = await serviceDb().schema("catalog").from("subjects").select("slug, owner_id, categories(slug)").eq("id", subjectId).single();
  if (error || !data?.slug) throw error ?? new Error("과목 키워드가 없음");
  const cat = data.owner_id || !data.categories ? "etc" : data.categories.slug;
  return `/learn/${mode}/${cat}/${data.slug}`;
}

/** 이메일+비밀번호 폼으로 로그인. 끝나면 홈(또는 next) 으로 간다 */
export async function login(page: Page, email: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(PASSWORD);
  await page.locator("form").filter({ has: page.getByLabel("비밀번호", { exact: true }) }).getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}

/**
 * 서버 액션(POST) 이 모두 끝날 때까지 기다린다. 풀이 화면은 답을 고르면 기록·진행 저장을 비동기로 보내므로,
 * 다음 동작(헷갈림 체크 등)이 그 결과(attemptId)에 기대면 먼저 이걸 부른다.
 */
export function trackPosts(page: Page) {
  let inflight = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") inflight++;
  });
  const done = (r: { method(): string }) => {
    if (r.method() === "POST") inflight = Math.max(0, inflight - 1);
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return async function settle(quietMs = 400) {
    await expect
      .poll(
        async () => {
          if (inflight > 0) return false;
          await page.waitForTimeout(quietMs);
          return inflight === 0;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  };
}

/** 풀이 화면의 선지 버튼 (본문 글자로 찾는다. 선지는 섞이므로 번호로 고르지 않는다) */
export const choice = (page: Page, text: RegExp) => page.getByRole("button", { name: text });

/** 지금 보이는 문항의 번호 (본문 "E2E 문항 N:" 에서) */
/** 풀이 화면이 total 개 중 n번째 자리이고, 보이는 문항이 시드의 n번 문항인지 (머리에는 문항 번호가 없다 — 문제 글로 확인) */
export async function expectQuestion(page: Page, n: number, total: number) {
  await expect(page.getByText(`${n} / ${total}`, { exact: true })).toBeVisible();
  await expect(page.getByText(new RegExp(`^E2E 문항 ${n}:`)).first()).toBeVisible();
}

export async function currentQuestionNo(page: Page): Promise<number> {
  const t = await page.getByText(/^E2E 문항 \d+:/).first().textContent();
  const m = /E2E 문항 (\d+):/.exec(t ?? "");
  if (!m) throw new Error(`문항 번호를 못 읽음: ${t}`);
  return Number(m[1]);
}

/** 다음 문항 / 마지막이면 결과 보기 (아래쪽 큰 버튼) */
export async function next(page: Page, last: boolean) {
  await page.getByRole("button", { name: last ? "결과 보기" : "다음", exact: true }).last().click();
}

/**
 * 홈 → "문제 풀기" 칸 → /learn/practice 목록 → 과목 화면까지 실제로 눌러 간다.
 * 대분류가 하나면 대분류 단계, 과목이 하나면 과목 단계를 건너뛰므로 단계 수는 시드에 따라 0~2.
 * 대분류 카드는 미리보기에 과목 이름이 있어 같은 이름으로 고른다. 지나온 목록 화면의 본문 글자를 돌려준다(누출 단언용)
 */
export async function openPracticeSubjectFromHome(page: Page, subjectName: string): Promise<string[]> {
  await page.goto("/");
  await page.getByRole("navigation", { name: "학습 모드" }).getByRole("link", { name: /문제 풀기/ }).click();
  await page.waitForURL(/\/learn\/practice(\/|\?|$)/);
  const lists: string[] = [];
  const atSubject = () => /^\/learn\/practice\/[^/]+\/[^/]+$/.test(new URL(page.url()).pathname);
  for (let step = 0; step < 2 && !atSubject(); step++) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    lists.push(await page.locator("main").innerText());
    const before = page.url();
    await page.locator("main").getByRole("link", { name: new RegExp(subjectName) }).first().click();
    await page.waitForURL((u) => u.toString() !== before);
  }
  await expect(page.getByRole("heading", { name: subjectName })).toBeVisible();
  return lists;
}

/**
 * 옛 주소 판정 길을 한 번 데운다 (주소 2/4): 개발 서버(next dev)는 처리기·화면을 처음 부를 때 컴파일하는데,
 * proxy 의 판정 호출은 2초 제한이라 첫 컴파일이 늦으면 화면 안의 넘김(200 + meta refresh)으로 내려가 308·404 단언이 흔들린다.
 * 판정 처리기, 옛 과목 주소(넘기는 쪽·없는 쪽), 키워드 주소, 404 경로를 차례로 부른다. 결과는 보지 않는다
 */
export async function warmAddressRoutes(subjectId: string): Promise<void> {
  const ctx = await apiRequest.newContext({ baseURL: E2E_BASE_URL });
  try {
    const old = `/learn/practice/${subjectId}`;
    const paths = [
      `/api/learn/address?u=${encodeURIComponent(old)}`,
      old,
      "/learn/practice/00000000-0000-4000-8000-000000000000",
      await subjectPath("practice", subjectId),
      "/__address-not-found",
    ];
    for (const p of paths) await ctx.get(p, { maxRedirects: 0, timeout: 120_000 }).catch(() => undefined);
  } finally {
    await ctx.dispose();
  }
}
