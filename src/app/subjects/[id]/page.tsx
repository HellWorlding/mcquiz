import { notFound, redirect } from "next/navigation";
import { getSubject } from "@/contexts/catalog/ui/loaders";

/** 옛 주소. 문제 풀기 화면으로, 모의고사 전용 과목은 모의고사 화면으로 넘긴다 (D-049) */
export default async function LegacySubjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = await getSubject(id);
  if (!subject) notFound();
  redirect(subject.examOnly ? `/learn/exam/${id}` : `/learn/practice/${id}`);
}
