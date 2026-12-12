import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login } from "./helpers";

test.describe("18. 레슨 책 보기와 개념 확인", () => {
  test("읽기 → 확인 문항 → 메달", async ({ page }) => {
    const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
      if (r.error || r.data == null) throw r.error ?? new Error("시드 실패");
      return r.data as NonNullable<T>;
    };
    const cat = serviceDb().schema("catalog");
    const subject = must(await cat.from("subjects").insert({ name: `${PREFIX}레슨과목_${Date.now().toString(36)}`, visibility: "public" }).select("id,name").single());
    try {
      const unit = must(await cat.from("units").insert({ subject_id: subject.id, no: 1, title: "지어낸 단원", sort: 1 }).select("id").single());
      // 1x1 PNG 를 비공개 버킷에 올려 두고, 본문의 mcq-image 참조가 서명 주소로 그려지는지 본다
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
      const up = await serviceDb().storage.from("lesson-images").upload(`${subject.id}/a1.png`, png, { contentType: "image/png" });
      if (up.error) throw up.error;
      const body = [
        "## 첫째 쪽",
        "지어낸 본문 하나입니다. <script>window.__xss = 1</script>",
        "",
        "## 둘째 쪽",
        "지어낸 본문 둘입니다.",
        "",
        "![지어낸 도표](mcq-image:example) ![](https://example.com/outside.png)",
        "",
        `![실제 그림](mcq-image:${subject.id}/a1.png)`,
      ].join("\n");
      const lesson = must(await serviceDb().schema("curriculum").from("lessons").insert({ subject_id: subject.id, unit_id: unit.id, title: "지어낸 레슨", body_md: body, status: "published" }).select("id").single());
      const mk = async (ord: number, prompt: string) => {
        const q = must(await cat.from("questions").insert({ subject_id: subject.id, set_id: null, lesson_id: lesson.id, unit_id: unit.id, ord, kind: "check", prompt, correct_choice: 1, choice_count: 4, explanation: `해설 ${ord}` }).select("id").single());
        const { error } = await cat.from("choices").insert([1, 2, 3, 4].map((o) => ({ question_id: q.id, ord: o, text: o === 1 ? `맞는 선지 ${ord}` : `틀린 선지 ${ord}-${o}`, explanation: null })));
        if (error) throw error;
      };
      await mk(1, "확인 문항 하나: 지어낸 질문");
      await mk(2, "확인 문항 둘: 지어낸 질문");

      await login(page, USER_EMAIL);
      await page.goto(`/learn/roadmap/${subject.id}`);
      await page.getByRole("link", { name: /지어낸 레슨/ }).first().click();
      await page.waitForURL(/\/lesson\//);

      // 읽기: 쪽 넘김. 원시 HTML 은 글자로, 그림은 자리 표시로
      await expect(page.getByText("지어낸 본문 하나입니다.")).toBeVisible();
      await expect(page.getByText("<script>", { exact: false })).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
      await expect(page.getByText("1 / 2쪽")).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByText("지어낸 본문 둘입니다.")).toBeVisible();
      await expect(page.getByText("그림: 지어낸 도표")).toBeVisible();
      // 서명 주소로 그려지는 그림은 하나뿐 (외부 주소·잘못된 참조는 자리 표시)
      await expect(page.locator("article img")).toHaveCount(1);
      await expect(page.locator("article img")).toHaveAttribute("src", /token=/);
      await page.getByRole("button", { name: "‹ 이전 쪽" }).click();
      await expect(page.getByText("지어낸 본문 하나입니다.")).toBeVisible();
      await page.getByRole("button", { name: "다음 쪽 ›" }).click();

      // 개념 확인: 하나는 틀리고 하나는 맞힌다
      await page.getByRole("button", { name: "개념 확인 풀기 ›" }).click();
      await expect(page.getByText("확인 문항 하나: 지어낸 질문")).toBeVisible();
      await page.getByRole("button", { name: "2번 선지" }).click();
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "다음 문항 ›" }).click();
      await page.getByRole("button", { name: "1번 선지" }).click();
      await expect(page.getByText("정답!", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "결과 보기" }).click();
      await expect(page.getByText("1 / 2 정답")).toBeVisible();
      await expect(page.getByText("수료했습니다")).toHaveCount(0);

      // 틀린 것만 다시 풀어 모두 맞히면 수료 (DB 가 판정한 결과)
      await page.getByRole("button", { name: "틀린 것 다시 풀기" }).click();
      await expect(page.getByText("확인 문항 하나: 지어낸 질문")).toBeVisible();
      await page.getByRole("button", { name: "1번 선지" }).click();
      await page.getByRole("button", { name: "결과 보기" }).click();
      await expect(page.getByText("수료했습니다", { exact: true })).toBeVisible();

      // 로드맵 지도에 메달(수료)
      await page.getByRole("link", { name: "‹ 로드맵" }).click();
      await expect(page.getByText("수료 1/1")).toBeVisible();
      await expect(page.getByRole("link", { name: /지어낸 레슨.*\(수료\)/ }).first()).toBeVisible();
    } finally {
      await serviceDb().storage.from("lesson-images").remove([`${subject.id}/a1.png`]);
      await cat.from("subjects").delete().eq("id", subject.id);
    }
  });

  test("초안은 학습자에게 404, 게스트는 로그인으로", async ({ page, browser }) => {
    const cat = serviceDb().schema("catalog");
    const { data: subject } = await cat.from("subjects").insert({ name: `${PREFIX}초안과목_${Date.now().toString(36)}`, visibility: "public" }).select("id").single();
    try {
      const { data: unit } = await cat.from("units").insert({ subject_id: subject!.id, no: 1, title: "초안 단원", sort: 1 }).select("id").single();
      const { data: lesson } = await serviceDb().schema("curriculum").from("lessons").insert({ subject_id: subject!.id, unit_id: unit!.id, title: "지어낸 초안", body_md: "## 초안", status: "draft" }).select("id").single();
      const url = `/learn/roadmap/${subject!.id}/lesson/${lesson!.id}`;
      await login(page, USER_EMAIL);
      // loading.tsx 로 스트리밍이 먼저 시작돼 HTTP 상태는 200 일 수 있다 → 화면의 404 로 본다
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
      await page.goto(`/learn/roadmap/${subject!.id}/lesson/not-a-uuid`);
      await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
      const guest = await (await browser.newContext()).newPage();
      await guest.goto(url);
      await expect(guest).toHaveURL(/\/login/);
    } finally {
      await cat.from("subjects").delete().eq("id", subject!.id);
    }
  });
});
