import { expect, test } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { promptOf, QUESTION_COUNT, seed } from "./seed";
import { login, subjectPath } from "./helpers";

test.describe("20. 문제지 인쇄 화면", () => {
  test("과목 화면의 단추로 열리고, 모드를 바꾸면 정답 부분이 나타났다 사라진다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);

    // 옛 주소(과목 id)로 와도 키워드 주소로 넘어가고, 인쇄 단추도 키워드 주소를 쓴다 (주소 2/4)
    const practice = await subjectPath("practice", s.publicSubject.id);
    await page.goto(`/learn/practice/${s.publicSubject.id}`);
    await expect(page).toHaveURL(new RegExp(`${practice}$`));
    await page.getByRole("link", { name: "문제지 인쇄" }).click();
    await expect(page).toHaveURL(new RegExp(`${practice}/print\\?.*mode=questions`));
    await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
    await expect(page.getByText(promptOf(1))).toBeVisible();
    await expect(page.getByText(promptOf(QUESTION_COUNT))).toBeVisible();
    await expect(page.getByTestId("worksheet-answers")).toHaveCount(0);

    await page.getByRole("link", { name: "문제 + 정답표" }).click();
    const answers = page.getByTestId("worksheet-answers");
    await expect(answers).toBeVisible();
    await expect(answers.getByText("1-①", { exact: true })).toBeVisible();
    await expect(answers.getByText(`${QUESTION_COUNT}-①`, { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "문제 + 정답·해설" }).click();
    await expect(page.getByTestId("worksheet-answers").getByText("문항 1 해설")).toBeVisible();

    await page.getByRole("link", { name: "문제만" }).click();
    await expect(page.getByTestId("worksheet-answers")).toHaveCount(0);

    // 인쇄할 때는 위의 선택·단추가 숨는다
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("button", { name: "인쇄" })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
  });
});
