import { expect, test, type Locator, type Page } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login, subjectPath } from "./helpers";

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
      const body = [
        "## 첫째 쪽",
        "지어낸 본문 하나입니다. <script>window.__xss = 1</script>",
        "",
        "## 둘째 쪽",
        "지어낸 본문 둘입니다.",
        "",
        "![지어낸 도표](mcq-image:example) ![](https://example.com/outside.png)",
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
      // 옛 id 주소로 들어와도 지도·레슨 링크는 키워드 주소다(단원·레슨 키워드는 DB 트리거가 채운다, 주소 2/4)
      expect(new URL(page.url()).pathname).not.toContain(subject.id);

      // 읽기: 쪽 넘김. 원시 HTML 은 글자로, 그림은 자리 표시로
      await expect(page.getByText("지어낸 본문 하나입니다.")).toBeVisible();
      await expect(page.getByText("<script>", { exact: false })).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
      await expect(page.getByText("1 / 2쪽")).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByText("지어낸 본문 둘입니다.")).toBeVisible();
      await expect(page.getByText("그림: 지어낸 도표")).toBeVisible();
      // 외부 주소·서명할 수 없는 참조는 그림이 아니라 자리 표시 (서명 주소로 그리는 경우는 단위 테스트가 고정 — CI 의 로컬 Supabase 에는 Storage 가 없다)
      await expect(page.locator("article img")).toHaveCount(0);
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

/** 학습 화면 위 경로 한 줄 (주소 3/4) */
const crumbs = (page: Page) => page.getByRole("navigation", { name: "경로", exact: true });

/** 한 줄(줄바꿈 없음)·페이지 가로 넘침 없음·마지막 칸이 화면 안·앞 칸 링크는 폭 44px 이상 */
async function expectCrumbsFit(page: Page, nav: Locator) {
  const o = await nav.locator("ol").evaluate((ol) => {
    const items = Array.from(ol.children).map((li) => li.getBoundingClientRect());
    const links = Array.from(ol.querySelectorAll("a")).map((a) => a.getBoundingClientRect().width);
    const last = ol.lastElementChild!.getBoundingClientRect();
    return { tops: new Set(items.map((r) => Math.round(r.top))).size, links, lastRight: last.right, lastWidth: last.width, vw: document.documentElement.clientWidth };
  });
  expect(o.tops, "경로 칸이 한 줄").toBe(1);
  for (const w of o.links) expect(w, "경로 링크 폭 44px").toBeGreaterThanOrEqual(44);
  expect(o.lastRight, "마지막 칸이 화면 안").toBeLessThanOrEqual(o.vw);
  expect(o.lastWidth, "마지막 칸이 보인다").toBeGreaterThan(40);
  const page_ = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(page_.sw, "페이지 가로 넘침").toBeLessThanOrEqual(page_.cw);
}

test.describe("18. 경로 한 줄 (주소 3/4, 360px)", () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

  test("대분류 › 과목 › 단원 › 레슨: 대분류·과목 칸만 같은 모드의 링크, 지금 화면은 링크 아님, 폰에서 한 줄", async ({ page, browser }) => {
    const cat = serviceDb().schema("catalog");
    const stamp = Date.now().toString(36);
    const categoryName = `${PREFIX}아주긴대분류이름_우주항공과학기술_${stamp}`;
    const { data: c, error: ce } = await cat.from("categories").insert({ name: categoryName }).select("id").single();
    if (ce || !c) throw ce ?? new Error("대분류 시드 실패");
    // 과목 둘: 대분류 칸을 눌렀을 때 단계 건너뛰기(과목 하나면 과목 화면으로) 없이 대분류 목록이 열리게.
    // 둘 다 게시 레슨(로드맵)과 보통 문항(문제 풀기)을 둬 게스트에게도 보이는 대분류로 만든다(대분류 칸이 404 가 되지 않게)
    const { data: subjects, error: se } = await cat
      .from("subjects")
      .insert([
        { name: `${PREFIX}경로과목_천체역학과궤도계산의기초이론_${stamp}`, visibility: "public", category_id: c.id },
        { name: `${PREFIX}경로과목둘_${stamp}`, visibility: "public", category_id: c.id },
      ])
      .select("id, name");
    if (se || !subjects || subjects.length !== 2) throw se ?? new Error("과목 시드 실패");
    const [subject, other] = subjects;
    const lessonTitle = "지어낸 레슨 타원 궤도의 이심률을 구하는 아주 긴 제목";
    try {
      for (const s of subjects) {
        const { data: unit, error: ue } = await cat.from("units").insert({ subject_id: s.id, no: 1, title: "지어낸 단원 케플러의 세 가지 법칙과 그 응용", sort: 1 }).select("id").single();
        if (ue || !unit) throw ue ?? new Error("단원 시드 실패");
        const { error: le } = await serviceDb()
          .schema("curriculum")
          .from("lessons")
          .insert({ subject_id: s.id, unit_id: unit.id, title: s.id === subject.id ? lessonTitle : "지어낸 다른 레슨", body_md: "## 첫째 쪽\n본문", status: "published" });
        if (le) throw le;
        // 보통 문항은 세트에 든다(questions_kind_shape_check: normal 은 set_id 필수)
        const { data: set, error: ste } = await cat.from("question_sets").insert({ subject_id: s.id, title: `${PREFIX}경로세트` }).select("id").single();
        if (ste || !set) throw ste ?? new Error("세트 시드 실패");
        const { data: q, error: qe } = await cat
          .from("questions")
          .insert({ subject_id: s.id, set_id: set.id, unit_id: unit.id, ord: 1, kind: "normal", prompt: "경로 줄 지어낸 문항", correct_choice: 1, choice_count: 4, explanation: null })
          .select("id")
          .single();
        if (qe || !q) throw qe ?? new Error("문항 시드 실패");
        const { error: che } = await cat.from("choices").insert([1, 2, 3, 4].map((o) => ({ question_id: q.id, ord: o, text: `지어낸 선지 ${o}`, explanation: null })));
        if (che) throw che;
      }
      const roadmap = await subjectPath("roadmap", subject.id);
      const categoryPath = roadmap.split("/").slice(0, 4).join("/");

      await login(page, USER_EMAIL);
      // 과목 화면: 대분류(링크, 이름 글자) › 과목(지금 화면)
      await page.goto(roadmap);
      let nav = crumbs(page);
      await expect(nav.getByRole("listitem")).toHaveCount(2);
      await expect(nav.getByRole("link")).toHaveCount(1);
      await expect(nav.getByRole("link")).toHaveAttribute("href", categoryPath);
      await expect(nav.getByRole("link")).toHaveText(categoryName);
      await expect(nav.locator('[aria-current="page"]')).toHaveText(subject.name);
      await expectCrumbsFit(page, nav);

      // 레슨 화면: 대분류 › 과목 › 단원(이름만) › 레슨(지금 화면)
      await page.getByRole("link", { name: /지어낸 레슨/ }).first().click();
      await page.waitForURL(/\/lesson\//);
      nav = crumbs(page);
      await expect(nav.getByRole("listitem")).toHaveCount(4);
      await expect(nav.getByRole("link")).toHaveCount(2);
      await expect(nav.locator('[aria-current="page"]')).toHaveText(lessonTitle);
      await expectCrumbsFit(page, nav);

      // 과목 칸 → 같은 모드의 과목 화면, 대분류 칸 → 그 대분류의 과목 목록
      await nav.getByRole("link").nth(1).click();
      await expect(page).toHaveURL((u) => u.pathname === roadmap);
      await crumbs(page).getByRole("link").first().click();
      await expect(page).toHaveURL((u) => u.pathname === categoryPath);
      await expect(page.getByText("과목을 고르세요.", { exact: true })).toBeVisible();
      await expect(page.locator("main").getByText(other.name, { exact: true })).toBeVisible();

      // 게스트(공개 과목, 문제 풀기)도 대분류 이름이 보인다 — 게스트 해석은 이름을 주지 않아 공개 읽기 모델에서 찾는다
      const guestCtx = await browser.newContext({ viewport: { width: 360, height: 780 } });
      try {
        const guest = await guestCtx.newPage();
        await guest.goto(await subjectPath("practice", subject.id));
        const g = crumbs(guest);
        await expect(g.getByRole("link")).toHaveText(categoryName);
        await expect(g.locator('[aria-current="page"]')).toHaveText(subject.name);
      } finally {
        await guestCtx.close();
      }
    } finally {
      await cat.from("subjects").delete().in("id", subjects.map((s) => s.id));
      await cat.from("categories").delete().eq("id", c.id);
    }
  });
});
