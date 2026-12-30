import { expect, test, type Page } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { correctText, QUESTION_COUNT, seed, serviceDb, wrongText } from "./seed";
import { choice, login, subjectPath, trackPosts } from "./helpers";

const N = QUESTION_COUNT;
/** 응시 화면 위치 표시 "n / N" (머리 줄 가운데. "저장 중…" 은 제목 줄에 따로 뜬다) */
const position = (page: Page, n: number) => page.getByText(new RegExp(`^${n} / ${N}`));
const omr = (page: Page) => page.locator("aside");
const bubble = (page: Page, row: number, circled: string) => omr(page).getByRole("button", { name: `${row} ${circled}`, exact: true });
/** 저장 직후 상태(선지 위치 = ord, 선지는 섞지 않는다) */
const wrongC = (i: number) => `오답선지 ${i}C`;

/** 모의고사 화면은 모의고사 전용 과목만 연다 (D-052): 잠깐 전용으로 바꿔 두고 끝나면 되돌린다 */
async function withExamOnly(subjectIds: string[], fn: () => Promise<void>): Promise<void> {
  const db = serviceDb().schema("catalog");
  await db.from("subjects").update({ exam_only: true }).in("id", subjectIds);
  try {
    await fn();
  } finally {
    await db.from("subjects").update({ exam_only: false }).in("id", subjectIds);
  }
}

/** service role 로 응시 행을 직접 만든다 (시간 조작용). startedAgoSec 초 전에 시작한 것으로 */
async function insertSitting(startedAgoSec: number, durationSec = 300): Promise<string> {
  const s = seed();
  const { data, error } = await serviceDb()
    .schema("learning")
    .from("exam_sittings")
    .insert({
      user_id: s.users.user.id,
      subject_id: s.publicSubject.id,
      title: `__e2e_직접응시`,
      paper_kind: "fixed",
      paper_ref: { e2e: `direct-${Date.now()}-${Math.random()}` },
      question_ids: s.questions.map((q) => q.id),
      duration_sec: durationSec,
      total: s.questions.length,
      started_at: new Date(Date.now() - startedAgoSec * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("응시 행을 만들지 못함");
  return data.id;
}

/** "남은 m:ss (m:ss)" → [남은 초, 총 초] */
async function readClock(page: Page): Promise<[number, number] | null> {
  const t = (await page.getByText(/^남은 \d+:\d\d \(\d+:\d\d\)$/).textContent().catch(() => null)) ?? "";
  const m = /남은 (\d+):(\d\d) \((\d+):(\d\d)\)/.exec(t);
  return m ? [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] : null;
}

test.describe.serial("14. 모의고사 — 한 응시를 시작부터 결과까지", () => {
  let page: Page;
  let settle: () => Promise<void>;
  let sittingId = "";

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    settle = trackPosts(page);
    await login(page, USER_EMAIL);
  });
  test.afterAll(async () => {
    await page.close();
  });

  test("1. 시작 전 화면: 이름·문항 수·기본 시간, 범위 밖 비활성, 5분 단위 맞춤, 시작 → 응시. 없는 세트", async () => {
    const s = seed();
    // D-052: 모의고사는 전용 과목의 세트로만 시작한다
    await withExamOnly([s.publicSubject.id], async () => {
      await page.goto(`/exam/start?set=00000000-0000-0000-0000-000000000000`);
      await expect(page.getByText("시험지를 찾을 수 없습니다.", { exact: true })).toBeVisible();

      await page.goto(`/exam/start?set=${s.setId}`);
      await expect(page.getByText(`__e2e_세트 · ${s.publicSubject.name}`, { exact: true })).toBeVisible();
      await expect(page.locator("dd").nth(1)).toHaveText(String(N));
      const minutes = page.getByLabel("시험 시간", { exact: true });
      // 기본 시간: 문항당 75초 → 8문항 600초 = 10분
      await expect(minutes).toHaveValue("10");
      const begin = page.getByRole("button", { name: "시험 시작", exact: true });
      await expect(begin).toBeEnabled();
      await minutes.fill("4");
      await expect(begin).toBeDisabled();
      await minutes.fill("181");
      await expect(begin).toBeDisabled();
      await minutes.fill("12");
      await minutes.blur();
      await expect(minutes).toHaveValue("10");
      await expect(begin).toBeEnabled();
      await begin.click();
      await page.waitForURL(/\/exam\/[0-9a-f-]{36}$/);
      sittingId = new URL(page.url()).pathname.split("/")[2];
      await expect(position(page, 1)).toBeVisible();
  
    });
  });

  test("2. 문항↔답안지 양방향 선택, 헷갈림, 새로고침 뒤 보존과 줄어든 남은 시간", async () => {
    await choice(page, new RegExp(`${wrongText(1)}$`)).click();
    await expect(choice(page, new RegExp(`${wrongText(1)}$`))).toHaveAttribute("aria-pressed", "true");
    await expect(bubble(page, 1, "②")).toHaveAttribute("aria-pressed", "true");
    await settle();

    await bubble(page, 3, "④").click();
    await expect(position(page, 3)).toBeVisible();
    await expect(choice(page, new RegExp(`${wrongC(3)}$`))).toHaveAttribute("aria-pressed", "true");
    await settle();
    await page.getByRole("button", { name: "헷갈림", exact: true }).click();
    await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toHaveAttribute("aria-pressed", "true");
    await settle();
    await expect(page.getByText(`안 푼 문항 ${N - 2} / 전체 ${N}`, { exact: true })).toBeVisible();

    await page.reload();
    await expect(position(page, 1)).toBeVisible();
    await expect(choice(page, new RegExp(`${wrongText(1)}$`))).toHaveAttribute("aria-pressed", "true");
    await expect(bubble(page, 1, "②")).toHaveAttribute("aria-pressed", "true");
    await expect(bubble(page, 3, "④")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(`안 푼 문항 ${N - 2} / 전체 ${N}`, { exact: true })).toBeVisible();
    await omr(page).getByRole("button", { name: "3", exact: true }).click();
    await expect(position(page, 3)).toBeVisible();
    await expect(choice(page, new RegExp(`${wrongC(3)}$`))).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toBeVisible();
    // 시간은 서버 시작 시각 기준으로 계속 흐른다
    await expect.poll(async () => {
      const c = await readClock(page);
      return c !== null && c[1] === 600 && c[0] < c[1];
    }).toBe(true);
  });

  test("3. 정답 비노출: 응답 본문(HTML·RSC)에 해설·정답 키 없음, 근거·AI·메모·단원 없음", async () => {
    const res = await page.goto(`/exam/${sittingId}`);
    expect(res?.ok()).toBe(true);
    await expect(position(page, 1)).toBeVisible();
    const bodies = [(await res?.text()) ?? "", await page.content()];
    const banned = ["correct_choice", "isCorrect", "is_correct", "e2e 단원"];
    for (let i = 1; i <= N; i++) banned.push(`문항 ${i} 해설`, `정답 해설 ${i}`, `오답 해설 ${i}A`);
    for (const body of bodies) {
      expect(body).toContain(correctText(1)); // 선지 글자는 있다 (본문을 제대로 읽었는지)
      for (const b of banned) expect(body, `응시 응답에 "${b}"`).not.toContain(b);
    }
    await expect(page.getByRole("button", { name: "근거 찾기" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /AI에게 묻기/ })).toHaveCount(0);
    await expect(page.locator("textarea")).toHaveCount(0);
    await expect(page.getByText("e2e 단원")).toHaveCount(0);
  });

  test("8. 단축키: 1 선택, → 이동, Q 헷갈림, Enter 는 모달 안 띄움", async () => {
    await page.reload();
    await expect(position(page, 1)).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("1");
    await expect(choice(page, new RegExp(`${correctText(1)}$`))).toHaveAttribute("aria-pressed", "true");
    await expect(bubble(page, 1, "①")).toHaveAttribute("aria-pressed", "true");
    await settle();
    await page.keyboard.press("ArrowRight");
    await expect(position(page, 2)).toBeVisible();
    await page.keyboard.press("KeyQ");
    await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toBeVisible();
    await settle();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("4. 제출 모달: 안 푼 번호 목록·계속 풀기·Esc, 전부 풀면 확인만, 확인 연타 → 결과 1개", async () => {
    const s = seed();
    const submit = page.getByRole("button", { name: "답안 제출", exact: true });
    const dialog = page.getByRole("dialog");
    // 지금: 1 ①, 2 헷갈림만, 3 ④+헷갈림 → 안 푼 2, 4~8
    await submit.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading")).toHaveText("안 푼 문항이 있습니다 (2, 4, 5, 6, 7, 8번).");
    await expect(dialog).toContainText("제출하시겠습니까?");
    await dialog.getByRole("button", { name: "계속 풀기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await submit.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // 나머지: 5 만 오답(②), 나머지는 정답(①) → 3·5 틀림, 6/8
    for (const [row, c] of [[2, "①"], [4, "①"], [5, "②"], [6, "①"], [7, "①"], [8, "①"]] as const) {
      await bubble(page, row, c).click();
      await expect(bubble(page, row, c)).toHaveAttribute("aria-pressed", "true");
      await settle();
    }
    await expect(page.getByText(`안 푼 문항 0 / 전체 ${N}`, { exact: true })).toBeVisible();
    await submit.click();
    await expect(dialog.getByRole("heading")).toHaveText("제출하시겠습니까?");
    await expect(dialog).not.toContainText("안 푼 문항");
    // 확인 연타 (상태가 바뀌기 전에 두 번)
    await dialog.getByRole("button", { name: "제출", exact: true }).evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await page.waitForURL(new RegExp(`/exam/${sittingId}/result$`));

    await withExamOnly([s.publicSubject.id], async () => {
      await page.goto(await subjectPath("exam", s.publicSubject.id));
      const history = page.locator(".card").filter({ has: page.getByRole("heading", { name: "지난 모의고사", exact: true }) });
      await expect(history.locator("li")).toHaveCount(1);
      await expect(history.locator("li")).toContainText(`6 / ${N}`);
    });
  });

  test("5. 결과: 점수, 다시 볼 문항이 위, 내 답·정답 배지, 오답만 보기, 해설, 재열람 동일, 응시 URL → 결과", async () => {
    await page.goto(`/exam/${sittingId}/result`);
    const head = page.locator("p.text-3xl");
    await expect(head).toHaveText(/\/ 8문항 ·|점/);
    await expect(head).toHaveText(`6 / ${N}문항 · 75점`);
    const headText = await head.textContent();
    await expect(page.getByText("맞음 6 · 틀림 2 · 안 푼 0", { exact: true })).toBeVisible();

    const reviewH = page.getByRole("heading", { name: /^다시 볼 문항/ });
    const restH = page.getByRole("heading", { name: /^맞은 문항/ });
    await expect(reviewH).toBeVisible();
    await expect(restH).toBeVisible();
    const [ry, cy] = [(await reviewH.boundingBox())?.y ?? 0, (await restH.boundingBox())?.y ?? 0];
    expect(ry).toBeLessThan(cy);

    const review = page.locator(".card").filter({ has: reviewH });
    const items = review.locator("ol > li");
    // 다시 볼 문항: 틀림 3·5 + 헷갈림 2 (+ 다른 spec 이 저장함에 넣은 문항이 있을 수 있다)
    const before = await items.count();
    expect(before).toBeGreaterThanOrEqual(3);
    const q3 = items.filter({ hasText: "E2E 문항 3:" });
    await expect(q3.getByText("내 답", { exact: true })).toBeVisible();
    await expect(q3.getByText("정답", { exact: true })).toBeVisible();
    await expect(q3.getByText("문항 3 해설", { exact: true })).toBeVisible();
    await expect(q3.getByText("정답 해설 3", { exact: true })).toBeVisible();

    const all = review.getByRole("button", { name: `전체 ${before}`, exact: true });
    const wrongOnly = review.getByRole("button", { name: "오답만 보기 2", exact: true });
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(wrongOnly).toHaveAttribute("aria-pressed", "false");
    await wrongOnly.click();
    await expect(wrongOnly).toHaveAttribute("aria-pressed", "true");
    await expect(all).toHaveAttribute("aria-pressed", "false");
    await expect(items).toHaveCount(2);
    await expect(items.filter({ hasText: "E2E 문항 2:" })).toHaveCount(0);
    await all.click();
    await expect(items).toHaveCount(before);

    await page.reload();
    await expect(head).toHaveText(headText ?? "");
    await page.goto(`/exam/${sittingId}`);
    await page.waitForURL(new RegExp(`/exam/${sittingId}/result$`));
    await expect(head).toHaveText(headText ?? "");
  });
});

test.describe("14. 모의고사 — 독립 케이스", () => {
  test("6. 마감 + 10초 지난 응시: 응시 URL → 결과(시간 초과 배지), 결과 URL 직접도 같음", async ({ page }) => {
    await login(page, USER_EMAIL);
    const a = await insertSitting(300 + 10);
    await page.goto(`/exam/${a}`);
    await page.waitForURL(new RegExp(`/exam/${a}/result$`));
    await expect(page.getByText("시간 초과로 자동 제출되었습니다.", { exact: true })).toBeVisible();
    await expect(page.locator("p.text-3xl")).toHaveText(`0 / ${N}문항 · 0점`);

    const b = await insertSitting(300 + 10);
    await page.goto(`/exam/${b}/result`);
    await expect(page).toHaveURL(new RegExp(`/exam/${b}/result$`));
    await expect(page.getByText("시간 초과로 자동 제출되었습니다.", { exact: true })).toBeVisible();
  });

  test.describe("모바일 390×844", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("7. 하단 답안지 버튼 → 시트, 버블은 시트 유지, 번호는 이동+닫힘, 가로 스크롤 없음", async ({ page }) => {
      const settle = trackPosts(page);
      await login(page, USER_EMAIL);
      const id = await insertSitting(0, 600);
      await page.goto(`/exam/${id}`);
      await expect(position(page, 1)).toBeVisible();
      const open = page.getByRole("button", { name: `답안지 0/${N}`, exact: true });
      await expect(open).toBeVisible();
      await open.click();
      const sheet = page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: "2 ①", exact: true }).click();
      await expect(sheet.getByRole("button", { name: "2 ①", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("heading", { name: `답안지 1/${N}`, exact: true })).toBeVisible();
      await settle();
      await sheet.getByRole("button", { name: "5", exact: true }).click();
      await expect(sheet).toBeHidden();
      await expect(position(page, 5)).toBeVisible();
      await expect(page.getByRole("button", { name: `답안지 1/${N}`, exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    });

    test("10. 이전·다음 버튼(위 큰 ←/→ · 아래): 첫 문항에서 이전, 마지막 문항에서 다음 비활성, 아래 다음은 맨 위로", async ({ page }) => {
      await login(page, USER_EMAIL);
      const id = await insertSitting(0, 600);
      await page.goto(`/exam/${id}`);
      await expect(position(page, 1)).toBeVisible();
      // 위 머리 줄의 ←/→ 와 카드 아래 이전·다음은 이름이 같다 — first = 위, last = 아래
      const prevs = page.getByRole("button", { name: "이전", exact: true });
      const nexts = page.getByRole("button", { name: "다음", exact: true });
      await expect(prevs).toHaveCount(2);
      await expect(nexts).toHaveCount(2);
      const [topPrev, topNext, prev, next] = [prevs.first(), nexts.first(), prevs.last(), nexts.last()];
      for (const b of [topPrev, prev]) await expect(b).toBeDisabled();
      for (const b of [topNext, next]) await expect(b).toBeEnabled();
      // 위 → 는 풀이 화면처럼 현재 문항에 답이 있으면 btn-primary
      await expect(topNext).not.toHaveClass(/\bbtn-primary\b/);
      await choice(page, new RegExp(`${correctText(1)}$`)).click();
      await expect(topNext).toHaveClass(/\bbtn-primary\b/);
      await topNext.click();
      await expect(position(page, 2)).toBeVisible();
      for (const b of [topPrev, prev, topNext, next]) await expect(b).toBeEnabled();
      await topPrev.click();
      await expect(position(page, 1)).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(position(page, 2)).toBeVisible();
      await page.keyboard.press("ArrowLeft");
      await expect(position(page, 1)).toBeVisible();
      // 아래 다음: 화면 맨 위로 (머리 줄이 보이게). 짧은 문항도 스크롤이 생기게 화면을 낮춘다
      await page.setViewportSize({ width: 390, height: 400 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      for (let i = 2; i <= N; i++) {
        await next.click();
        await expect(position(page, i)).toBeVisible();
        if (i === 2) await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      }
      for (const b of [topNext, next]) await expect(b).toBeDisabled();
      for (const b of [topPrev, prev]) await expect(b).toBeEnabled();
    });
  });

  // 390px 10분은 남은 시간이 다 보인다. 360px(10분·180분)은 남은 시간 뒤쪽 "(전체)" 가 잘려도 되지만(글꼴에 따라 몇 px 차이), 버튼은 밀리지 않고 앞부분 "남은 m:ss" 는 보인다
  for (const [width, durationSec] of [[390, 600], [360, 600], [360, 10800]] as const) {
    const clipOk = width < 390;
    test.describe(`모바일 ${width}px 머리 줄 (${durationSec / 60}분)`, () => {
      test.use({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
      test(`11. 머리 줄(← · n/N·남은 시간 · →): 버튼 44px 높이·96px 폭 이상, 넘침 없음 (${width}px, ${durationSec / 60}분)`, async ({ page }) => {
        await login(page, USER_EMAIL);
        const id = await insertSitting(0, durationSec);
        await page.goto(`/exam/${id}`);
        await expect(position(page, 1)).toBeVisible();
        const bar = page.getByRole("button", { name: "이전", exact: true }).first().locator("..");
        await expect(bar.locator(":scope > *")).toHaveCount(3);
        await expect(bar).toContainText(/남은 \d+:\d\d/);
        const check = async () => {
          const r = await bar.evaluate((node) => {
            const kids = Array.from(node.children) as HTMLElement[];
            const [pos, timer] = Array.from(kids[1].children) as HTMLElement[];
            const box = (el: HTMLElement) => {
              const b = el.getBoundingClientRect();
              return { text: (el.textContent ?? "").trim(), sw: el.scrollWidth, cw: el.clientWidth, w: b.width, h: b.height };
            };
            // 남은 시간 앞부분("남은 179:59")만 같은 글꼴로 그려 잰 폭 — 타이머 칸이 이보다 넓으면 앞부분이 보인다
            const probe = timer.cloneNode() as HTMLElement;
            probe.textContent = (timer.textContent ?? "").split(" (")[0];
            Object.assign(probe.style, { position: "absolute", visibility: "hidden", maxWidth: "none", width: "auto" });
            document.body.appendChild(probe);
            const headW = probe.getBoundingClientRect().width;
            probe.remove();
            return { barH: node.getBoundingClientRect().height, buttons: [box(kids[0]), box(kids[2])], center: box(kids[1]), pos: box(pos), timer: { ...box(timer), headW, font: parseFloat(getComputedStyle(timer).fontSize) } };
          });
          expect(r.barH, "머리 줄 높이").toBeLessThanOrEqual(60);
          for (const b of r.buttons) {
            expect(b.h, `버튼 높이: "${b.text}"`).toBeGreaterThanOrEqual(44);
            expect(b.w, `버튼 폭: "${b.text}"`).toBeGreaterThanOrEqual(96);
            expect(b.sw, `넘침: "${b.text}"`).toBeLessThanOrEqual(b.cw);
          }
          for (const b of [r.center, r.pos]) expect(b.sw, `넘침: "${b.text}"`).toBeLessThanOrEqual(b.cw);
          expect(r.timer.font, "남은 시간 글자 12px 이상").toBeGreaterThanOrEqual(12);
          if (clipOk) expect(r.timer.cw, `남은 시간 앞부분이 보임: "${r.timer.text}"`).toBeGreaterThanOrEqual(r.timer.headW - 0.5);
          else expect(r.timer.sw, `넘침: "${r.timer.text}"`).toBeLessThanOrEqual(r.timer.cw);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        };
        await check();
        await page.getByRole("button", { name: "다음", exact: true }).first().click();
        await expect(position(page, 2)).toBeVisible();
        await check();
      });
    });
  }

  test("9. 지난 모의고사: 응시 0건 과목·게스트에게는 없음", async ({ page, browser }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await withExamOnly([s.markdown.subjectId, s.publicSubject.id], async () => {
      await page.goto(await subjectPath("exam", s.markdown.subjectId));
      await expect(page.getByRole("heading").first()).toBeVisible();
      await expect(page.getByText("지난 모의고사", { exact: true })).toHaveCount(0);

      const guest = await browser.newPage();
      await guest.goto(await subjectPath("exam", s.publicSubject.id));
      await expect(guest.getByText(s.publicSubject.name).first()).toBeVisible();
      await expect(guest.getByText("지난 모의고사", { exact: true })).toHaveCount(0);
      await guest.close();
    });
  });
});
