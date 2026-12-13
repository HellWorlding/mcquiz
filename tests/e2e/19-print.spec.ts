import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login } from "./helpers";

test.describe("19. 레슨·요약 인쇄 화면", () => {
  test("공개 과목: 게시 레슨만 인쇄 화면에, 초안·외부 그림은 없음, 게스트는 레슨은 로그인으로·요약은 열림", async ({ page, browser }) => {
    const cat = serviceDb().schema("catalog");
    const { data: subject } = await cat.from("subjects").insert({ name: `${PREFIX}인쇄과목_${Date.now().toString(36)}`, visibility: "public" }).select("id").single();
    try {
      const { data: units, error: unitErr } = await cat.from("units").insert([{ subject_id: subject!.id, no: 1, title: "지어낸 단원", sort: 1 }, { subject_id: subject!.id, no: 2, title: "지어낸 둘째 단원", sort: 2 }]).select("id");
      if (unitErr) throw unitErr;
      const unit = units![0];
      const cur = serviceDb().schema("curriculum");
      const ins = await cur.from("lessons").insert([
        { subject_id: subject!.id, unit_id: unit.id, title: "지어낸 게시 레슨", body_md: "## 첫째 쪽\n지어낸 본문 하나\n\n![외부](https://example.com/x.png) <script>window.__xss = 1</script>", status: "published" },
        { subject_id: subject!.id, unit_id: units![1].id, title: "지어낸 초안 레슨", body_md: "## 초안\n지어낸 초안 본문", status: "draft" },
      ]);
      if (ins.error) throw ins.error;
      await cur.from("summaries").insert({ subject_id: subject!.id, body: { conclusion: "지어낸 결론", units: [{ unit_path: ["지어낸 단원"], keywords: [{ term: "지어낸 용어", desc: "지어낸 풀이", star: true, source: "지어낸 원문" }] }] }, status: "published" });

      await login(page, USER_EMAIL);
      await page.goto(`/learn/roadmap/${subject!.id}/print`);
      await expect(page.getByRole("heading", { name: "지어낸 게시 레슨" })).toBeVisible();
      await expect(page.getByText("지어낸 본문 하나")).toBeVisible();
      await expect(page.getByText("<script>", { exact: false })).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
      await expect(page.locator("main img")).toHaveCount(0);
      await expect(page.getByText("지어낸 초안")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "인쇄" })).toBeVisible();
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("button", { name: "인쇄" })).toBeHidden();
      await page.emulateMedia({ media: "screen" });

      await page.goto(`/learn/summary/${subject!.id}/print`);
      await expect(page.getByText("지어낸 결론")).toBeVisible();
      await expect(page.getByText("지어낸 원문")).toBeVisible();

      const guest = await (await browser.newContext()).newPage();
      await guest.goto(`/learn/roadmap/${subject!.id}/print`);
      await expect(guest).toHaveURL(/\/login/);
      await guest.goto(`/learn/summary/${subject!.id}/print`);
      await expect(guest.getByText("지어낸 결론")).toBeVisible();
    } finally {
      await cat.from("subjects").delete().eq("id", subject!.id);
    }
  });

  test("제한 과목: 권한 없는 사용자는 404, 게스트는 레슨은 로그인으로·요약은 404, 내용이 본문에 없다", async ({ page, browser }) => {
    const cat = serviceDb().schema("catalog");
    const { data: subject } = await cat.from("subjects").insert({ name: `${PREFIX}제한인쇄_${Date.now().toString(36)}`, visibility: "restricted" }).select("id,name").single();
    try {
      const { data: unit } = await cat.from("units").insert({ subject_id: subject!.id, no: 1, title: "지어낸 단원", sort: 1 }).select("id").single();
      const cur = serviceDb().schema("curriculum");
      await cur.from("lessons").insert({ subject_id: subject!.id, unit_id: unit!.id, title: "지어낸 비밀 레슨", body_md: "## 쪽\n지어낸 비밀 본문", status: "published" });
      await cur.from("summaries").insert({ subject_id: subject!.id, body: { conclusion: "지어낸 비밀 결론" }, status: "published" });
      await login(page, USER_EMAIL);
      for (const mode of ["roadmap", "summary"]) {
        // loading.tsx 로 스트리밍이 먼저 시작돼 HTTP 상태는 200 일 수 있다 → 화면의 404 로 본다
        await page.goto(`/learn/${mode}/${subject!.id}/print`);
        await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
        const html = await page.content();
        expect(html).not.toContain("지어낸 비밀");
        expect(html).not.toContain(subject!.name);
      }
      const guest = await (await browser.newContext()).newPage();
      await guest.goto(`/learn/roadmap/${subject!.id}/print`);
      await expect(guest).toHaveURL(/\/login/);
      await guest.goto(`/learn/summary/${subject!.id}/print`);
      await expect(guest.getByRole("heading", { name: "404" })).toBeVisible();
      expect(await guest.content()).not.toContain("지어낸 비밀");
    } finally {
      await cat.from("subjects").delete().eq("id", subject!.id);
    }
  });
});
