import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { seed, serviceDb } from "./seed";
import { login } from "./helpers";

const examLinks = 'a[href^="/exam/start"]';

test.describe("16. 문제 풀기와 모의고사 화면 나누기", () => {
  test("옛 과목 주소 → 문제 풀기. 세트 탭에는 모의고사 입구가 없고, 모의고사 화면에만 있다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);

    await page.goto(`/subjects/${s.publicSubject.id}`);
    await expect(page).toHaveURL(new RegExp(`/learn/practice/${s.publicSubject.id}$`));
    await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
    await page.getByRole("button", { name: "세트", exact: true }).click();
    await expect(page.locator(`a[href="/quiz?set=${s.setId}&count=all&order=seq"]`)).toBeVisible();
    await expect(page.locator(`a[href="/quiz?set=${s.setId}&count=all&order=random"]`)).toBeVisible();
    await expect(page.locator(examLinks)).toHaveCount(0);

    await page.goto(`/learn/exam/${s.publicSubject.id}`);
    await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
    await expect(page.locator(`a[href="/exam/start?set=${s.setId}"]`)).toBeVisible();
    await expect(page.locator('a[href^="/quiz?set="]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "세트", exact: true })).toHaveCount(0);
  });

  test("모의고사 전용 과목: 옛 주소와 문제 풀기 주소 모두 모의고사 화면으로", async ({ page }) => {
    const db = serviceDb().schema("catalog");
    const { data: subject, error } = await db
      .from("subjects")
      .insert({ name: `${PREFIX}전용과목_${Date.now().toString(36)}`, visibility: "public", exam_only: true })
      .select("id,name")
      .single();
    if (error || !subject) throw error ?? new Error("과목을 만들지 못함");
    try {
      const { data: set, error: setErr } = await db.from("question_sets").insert({ subject_id: subject.id, title: `${PREFIX}전용 회차` }).select("id").single();
      if (setErr || !set) throw setErr ?? new Error("세트를 만들지 못함");
      await login(page, USER_EMAIL);
      for (const path of [`/subjects/${subject.id}`, `/learn/practice/${subject.id}`]) {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`/learn/exam/${subject.id}$`));
        await expect(page.getByRole("heading", { name: subject.name })).toBeVisible();
        await expect(page.locator(`a[href="/exam/start?set=${set.id}"]`)).toBeVisible();
      }
    } finally {
      await db.from("subjects").delete().eq("id", subject.id);
    }
  });

  test("게스트: 모의고사 화면에는 입구 대신 로그인 안내", async ({ page }) => {
    const s = seed();
    await page.goto(`/learn/exam/${s.publicSubject.id}`);
    await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
    await expect(page.getByText("모의고사는 로그인 뒤 응시할 수 있습니다.", { exact: true })).toBeVisible();
    await expect(page.locator(examLinks)).toHaveCount(0);
  });
});
