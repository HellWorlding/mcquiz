import { expect, test, type Page } from "@playwright/test";
import { E2E_BASE_URL, USER_EMAIL } from "./env";
import { seed } from "./seed";
import { login } from "./helpers";

/**
 * 모드 목록의 숨기기 모드 (2026-12-26 결정): "과목을 고르세요." 줄에 켜고 끄는 버튼 하나만 있고,
 * 켰을 때(?edit=hide)만 카드 귀퉁이에 "숨기기" 가 나온다. 게스트에게는 켜고 끄는 버튼도 없다.
 * 시드 과목은 대분류가 없어 모두 "기타"(/learn/practice/etc, 옛 ?cat=none) 에 든다. 여기서는 숨기기를 누르지 않는다(다른 테스트의 과목이 사라지지 않게).
 */
const LIST = "/learn/practice/etc";
const main = (page: Page) => page.locator("main");
const toggle = (page: Page, name: "숨기기" | "완료") => main(page).getByRole("link", { name, exact: true });
/** 카드 귀퉁이 버튼: 접근 이름이 "<과목> 숨기기" */
const cardHides = (page: Page) => main(page).getByRole("button", { name: /.+ 숨기기$/ });

test.describe("23. 모드 목록 숨기기 켜고 끄기", () => {
  test("로그인 사용자: 버튼 하나로 켜면 카드마다 숨기기, 완료로 끄면 사라짐", async ({ page }) => {
    const s = seed();
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, USER_EMAIL);
    // 옛 주소 ?cat=none 은 키워드 주소로 넘어간다 (주소 2/4)
    await page.goto("/learn/practice?cat=none");
    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    await expect(main(page).getByText("과목을 고르세요.", { exact: true })).toBeVisible();

    // 평소: 켜는 버튼 하나, 카드 숨기기 없음
    await expect(toggle(page, "숨기기")).toHaveCount(1);
    await expect(toggle(page, "숨기기")).toHaveAttribute("aria-pressed", "false");
    await expect(cardHides(page)).toHaveCount(0);

    // 켜기: 주소에 edit=hide, 대분류 값은 그대로. 카드마다 숨기기
    await toggle(page, "숨기기").click();
    await page.waitForURL((u) => u.searchParams.get("edit") === "hide");
    expect(new URL(page.url()).pathname).toBe(LIST);
    await expect(toggle(page, "완료")).toHaveAttribute("aria-pressed", "true");
    await expect(toggle(page, "숨기기")).toHaveCount(0);
    const cardButton = main(page).getByRole("button", { name: `${s.publicSubject.name} 숨기기`, exact: true });
    await expect(cardButton).toBeVisible();
    expect(await cardHides(page).count()).toBe(await main(page).locator("li").count());

    // 귀퉁이 버튼이 과목 이름을 덮지 않고, 가로 스크롤이 생기지 않는다 (390px)
    // filter 의 has 는 바깥 li 안에서 찾으므로 main 으로 시작하지 않는 locator 를 쓴다
    const card = main(page).locator("li").filter({ has: page.getByRole("button", { name: `${s.publicSubject.name} 숨기기`, exact: true }) });
    const title = await card.getByText(s.publicSubject.name, { exact: true }).boundingBox();
    const btn = await cardButton.boundingBox();
    expect(title && btn).toBeTruthy();
    expect(btn!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // 완료: 끄면 카드 숨기기가 사라지고 켜는 버튼으로 돌아온다
    await toggle(page, "완료").click();
    await page.waitForURL((u) => !u.searchParams.has("edit"));
    expect(new URL(page.url()).pathname).toBe(LIST);
    await expect(toggle(page, "숨기기")).toHaveCount(1);
    await expect(cardHides(page)).toHaveCount(0);
  });

  test("게스트: 켜고 끄는 버튼도, 카드 숨기기도 없다 (edit=hide 주소로 와도)", async ({ browser }) => {
    const guest = await browser.newContext();
    try {
      const page = await guest.newPage();
      for (const path of [LIST, `${LIST}?edit=hide`]) {
        await page.goto(`${E2E_BASE_URL}${path}`); // 새 컨텍스트는 baseURL 을 물려받지 않을 수 있어 전체 주소
        await expect(main(page).getByText("과목을 고르세요.", { exact: true })).toBeVisible();
        await expect(toggle(page, "숨기기")).toHaveCount(0);
        await expect(toggle(page, "완료")).toHaveCount(0);
        await expect(cardHides(page)).toHaveCount(0);
      }
    } finally {
      await guest.close();
    }
  });
});
