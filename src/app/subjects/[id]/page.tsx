import { notFound, redirect } from "next/navigation";
import { subjectHref } from "@/contexts/catalog";
import { resolveAddress } from "@/contexts/catalog/ui/loaders";

/** 옛 주소. 문제 풀기 화면으로, 모의고사 전용 과목은 모의고사 화면으로 넘긴다 (D-049). 넘기는 곳은 키워드 주소 (주소 2/4) */
export default async function LegacySubjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await resolveAddress({ category: "", subject: id });
  if (!r.ok) return <p role="alert" className="card text-bad">과목 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>;
  if (!r.data) notFound();
  redirect(subjectHref(r.data.subject.examOnly ? "exam" : "practice", r.data.address));
}
