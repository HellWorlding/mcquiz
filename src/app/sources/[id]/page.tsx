import { notFound } from "next/navigation";
import { requireUser } from "@/contexts/access/server";
import { loadSourceReader } from "@/contexts/knowledge/ui/loaders";
import { SourceReader } from "@/contexts/knowledge/ui/components/SourceReader";
import { subjectHrefOf } from "@/contexts/catalog/ui/loaders";

export const metadata = { title: "원문 보기" };

/** 자료(스크립트·책) 원문. 권한은 RLS 가 결정한다 */
export default async function SourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ chunk?: string; page?: string; hl?: string; q?: string }>;
}) {
  const { id } = await params;
  // hl 이 새 이름, q 는 예전 링크용
  const { chunk, page, hl, q: oldQ } = await searchParams;
  const q = hl ?? oldQ;
  await requireUser(`/sources/${id}`);
  const data = await loadSourceReader(id, { chunk, page, q });
  if (!data) notFound();
  const { subjectId, ...rest } = data;
  return <SourceReader {...rest} backHref={await subjectHrefOf("practice", subjectId)} />;
}
