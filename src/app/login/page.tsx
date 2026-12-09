import { AuthForm } from "@/contexts/access/ui/components/AuthForm";

export const metadata = { title: "로그인" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return <AuthForm mode="login" next={next} linkError={error === "link" || error === "auth"} />;
}
