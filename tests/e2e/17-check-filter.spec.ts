import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login, subjectPath } from "./helpers";

const NORMAL = "보통 문항 하나: 지어낸 질문";
const CHECK = "개념 확인 문항 하나: 지어낸 질문";

test.describe("17. 개념 확인 포함 거름망", () => {
  test("기본은 개념 확인 문항이 빠지고, 거름망을 켜면 퀴즈에 들어온다", async ({ page }) => {
    const db = serviceDb().schema("catalog");
    const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
      if (r.error || r.data == null) throw r.error ?? new Error("시드 실패");
      return r.data as NonNullable<T>;
    };
    const { data: subject, error: subjectErr } = await db.from("subjects").insert({ name: `${PREFIX}확인과목_${Date.now().toString(36)}`, visibility: "public" }).select("id,name").single();
    if (subjectErr || !subject) throw subjectErr ?? new Error("과목을 만들지 못함");
    try {
      const unit = must(await db.from("units").insert({ subject_id: subject.id, no: 1, title: "거름망 단원", sort: 1 }).select("id").single());
      const set = must(await db.from("question_sets").insert({ subject_id: subject.id, title: `${PREFIX}확인 세트` }).select("id").single());
      const normal = must(await db.from("questions").insert({ subject_id: subject.id, set_id: set.id, unit_id: unit.id, ord: 1, prompt: NORMAL, correct_choice: 1, choice_count: 4 }).select("id").single());
      // 개념 확인 문항은 게시 레슨에 붙어야 학습자에게 읽힌다 (레슨에서 떨어진 것은 편집자만 읽는다, 학습 모드 10/19)
      const lesson = must(await serviceDb().schema("curriculum").from("lessons").insert({ subject_id: subject.id, unit_id: unit.id, title: "거름망 레슨", body_md: "## 지어낸 본문", status: "published" }).select("id").single());
      const check = must(await db.from("questions").insert({ subject_id: subject.id, set_id: null, lesson_id: lesson.id, unit_id: unit.id, ord: 2, kind: "check", prompt: CHECK, correct_choice: 1, choice_count: 4 }).select("id").single());
      for (const q of [normal, check]) {
        const { error } = await db.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.id, ord, text: ord === 1 ? "맞는 선지" : `틀린 선지 ${ord}`, explanation: null })));
        if (error) throw error;
      }

      await login(page, USER_EMAIL);
      const startWith = async (includeCheck: boolean) => {
        await page.goto(await subjectPath("practice", subject.id));
        await page.getByRole("checkbox", { name: /거름망 단원/ }).check();
        const filter = page.getByRole("checkbox", { name: /개념 확인 포함/ });
        await expect(filter).toBeChecked(); // 기본은 켬 (D-054)
        if (!includeCheck) await filter.uncheck();
        await page.getByRole("button", { name: "시작", exact: true }).click();
        await page.waitForURL(/\/quiz\?/);
      };

      await startWith(false);
      expect(new URL(page.url()).searchParams.get("check")).toBeNull();
      await expect(page.getByText("1 / 1", { exact: true })).toBeVisible();
      await expect(page.getByText(NORMAL).first()).toBeVisible();

      await startWith(true);
      expect(new URL(page.url()).searchParams.get("check")).toBe("1");
      await expect(page.getByText("1 / 2", { exact: true })).toBeVisible();
    } finally {
      await db.from("subjects").delete().eq("id", subject.id);
    }
  });
});
