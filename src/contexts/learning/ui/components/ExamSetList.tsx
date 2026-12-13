import type { QuestionSet, Subject } from "@/contexts/catalog";
import { getT } from "@/shared/i18n/server";
import { ExamEntryButton } from "./ExamEntryButton";
import { StartHeader } from "./StartHeader";

/**
 * 모의고사 모드의 과목 화면: 세트(회차)마다 모의고사 입구만 둔다. 응시는 로그인 사용자만.
 * 순서대로·무작위 풀기는 문제 풀기 모드(PracticeStart)에 있다.
 */
export async function ExamSetList({ subject, sets, loggedIn }: { subject: Pick<Subject, "id" | "name">; sets: QuestionSet[]; loggedIn: boolean }) {
  const t = await getT();
  return (
    <section className="flex flex-col gap-4">
      <StartHeader subject={subject} />
      <ul className="flex flex-col gap-2">
        {sets.length === 0 && <li className="card text-muted">{t("start.no_sets")}</li>}
        {sets.map((s) => (
          <li key={s.id} className="card flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold">{s.title}</div>
              <div className="text-sm text-muted">{t("common.count_questions", { n: s.questionCount ?? 0 })}</div>
            </div>
            {loggedIn ? <ExamEntryButton setId={s.id} className="btn-primary btn-sm" /> : <span className="text-sm text-muted">{t("exam.login_required")}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
