import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { seed, serviceDb } from "./seed";
import { login, subjectPath, warmAddressRoutes } from "./helpers";

const examLinks = 'a[href^="/exam/start"]';

test.describe("16. 문제 풀기와 모의고사 화면 나누기", () => {
  // 개발 서버의 첫 컴파일이 proxy 판정 제한(2초)을 넘지 않게 옛 주소 길을 먼저 데운다
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    await warmAddressRoutes(seed().publicSubject.id);
  });

  test("일반 과목: 문제 풀기는 단원만(묶음·세트 탭 없음), 모의고사 주소는 문제 풀기로 넘어간다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);

    // 옛 주소(과목 id)는 키워드 주소로 넘어간다 (주소 2/4)
    const practice = await subjectPath("practice", s.publicSubject.id);
    await page.goto(`/subjects/${s.publicSubject.id}`);
    await expect(page).toHaveURL(new RegExp(`${practice}$`));
    // 옛 주소는 proxy 가 진짜 308 로 넘긴다 (쿼리 유지)
    for (const [path, want] of [
      [`/learn/practice/${s.publicSubject.id}`, practice],
      [`/learn/practice/${s.publicSubject.id}/print?mode=answers`, `${practice}/print?mode=answers`],
      [`/subjects/${s.publicSubject.id}`, practice],
    ]) {
      const res = await page.request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(308);
      const loc = new URL(res.headers()["location"], "http://x");
      expect(loc.pathname + loc.search, path).toBe(want);
    }
    await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
    await expect(page.getByRole("button", { name: "세트", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "묶음", exact: true })).toHaveCount(0);
    await expect(page.locator('a[href^="/quiz?set="]')).toHaveCount(0);
    await expect(page.locator(examLinks)).toHaveCount(0);

    await page.goto(`/learn/exam/${s.publicSubject.id}`);
    await expect(page).toHaveURL(new RegExp(`${practice}$`));
    await page.goto(await subjectPath("exam", s.publicSubject.id));
    await expect(page).toHaveURL(new RegExp(`${practice}$`));
    await expect(page.locator(examLinks)).toHaveCount(0);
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
      const exam = await subjectPath("exam", subject.id);
      for (const path of [`/subjects/${subject.id}`, `/learn/practice/${subject.id}`, await subjectPath("practice", subject.id)]) {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`${exam}$`));
        await expect(page.getByRole("heading", { name: subject.name })).toBeVisible();
        await expect(page.locator(`a[href="/exam/start?set=${set.id}"]`)).toBeVisible();
      }
    } finally {
      await db.from("subjects").delete().eq("id", subject.id);
    }
  });

  test("게스트: 모의고사 화면에는 입구 대신 로그인 안내", async ({ page }) => {
    const db = serviceDb().schema("catalog");
    const { data: subject, error } = await db
      .from("subjects")
      .insert({ name: `${PREFIX}게스트전용_${Date.now().toString(36)}`, visibility: "public", exam_only: true })
      .select("id,name")
      .single();
    if (error || !subject) throw error ?? new Error("과목을 만들지 못함");
    try {
      await db.from("question_sets").insert({ subject_id: subject.id, title: `${PREFIX}게스트 회차` });
      await page.goto(`/learn/exam/${subject.id}`);
      await expect(page.getByRole("heading", { name: subject.name })).toBeVisible();
      await expect(page.getByText("모의고사는 로그인 뒤 응시할 수 있습니다.", { exact: true })).toBeVisible();
      await expect(page.locator(examLinks)).toHaveCount(0);
    } finally {
      await db.from("subjects").delete().eq("id", subject.id);
    }
  });
});
