import Link from "next/link";
import { getCurrentUser } from "@/contexts/access/server";
import { listSubjectsByActivity } from "@/contexts/learning/ui/loaders";
import { env } from "@/shared/env";
import { getT } from "@/shared/i18n/server";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const [user, t] = await Promise.all([getCurrentUser(), getT()]);
  if (!user && !env.publicGuestAccess) {
    return (
      <section className="mt-10 text-center">
        <h1 className="text-3xl font-bold">MCQuiz</h1>
        <p className="mt-3 text-muted">{t("home.tagline")}</p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/login" className="btn-primary">
            {t("auth.login")}
          </Link>
          <Link href="/signup" className="btn-secondary">
            {t("auth.signup")}
          </Link>
        </div>
      </section>
    );
  }
  // 최근 활동한 과목(풀이·저장·모의고사 응시 → 약점 많음 → 만든 순)을 먼저 보인다
  const subjects = await listSubjectsByActivity();
  return (
    <section>
      {error === "forbidden" && <p className="mb-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.forbidden")}</p>}
      {error === "link" && <p className="mb-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{t("home.link_expired")}</p>}
      <h1 className="mb-4 text-2xl font-bold">{t("home.title")}</h1>
      {subjects.length === 0 ? (
        <p className="card text-muted">{t("home.empty")}</p>
      ) : (
        <ul className="grid gap-3">
          {subjects.map((s) => (
            <li key={s.id}>
              <Link href={`/learn/practice/${s.id}`} className="card flex items-center justify-between hover:border-accent">
                <span className="text-lg font-semibold">{s.name}</span>
                <span className={`badge ${s.visibility === "restricted" ? "bg-warn-soft text-warn" : "bg-accent-soft text-accent"}`}>
                  {s.visibility === "restricted" ? t("home.restricted") : t("home.public")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
