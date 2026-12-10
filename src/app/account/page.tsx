import { requireUser } from "@/contexts/access/server";
import { PasswordForm } from "@/contexts/access/ui/components/PasswordForm";
import { getT } from "@/shared/i18n/server";
import { McpConnectCard } from "@/contexts/integration/ui";
import { headers } from "next/headers";
import Link from "next/link";

export const metadata = { title: "내 계정" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const user = await requireUser("/account");
  const t = await getT();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "mcquiz.site";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return (
    <section className="mx-auto mt-6 flex max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("account.title")}</h1>
      {(await searchParams).reset === "1" && <p className="card text-sm text-accent">{t("account.reset_notice")}</p>}
      {(await searchParams).reset === "1" && <p className="text-sm text-muted">{user.email} 계정의 비밀번호를 바꿉니다.</p>}
      <Link href="/account/sets" className="card font-medium">{t("authoring.mySets.link")}</Link>
      <PasswordForm email={user.email} />
      <McpConnectCard url={`${proto}://${host}/api/mcp`} />
    </section>
  );
}
