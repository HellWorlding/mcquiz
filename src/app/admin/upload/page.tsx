import { getUnitTree, listSubjects, subjectHrefOf } from "@/contexts/catalog/ui/loaders";
import { UploadWizard } from "@/contexts/catalog/ui/components/UploadWizard";

export const metadata = { title: "문제 업로드" };

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ subject?: string }> }) {
  const { subject } = await searchParams;
  const subjects = (await listSubjects()).filter((s) => s.visibility !== "personal");
  const current = subjects.find((s) => s.id === subject) ?? subjects[0];
  if (!current) return <p className="card text-muted">먼저 과목을 만드세요.</p>;
  // 과목을 바꾸면 이 화면을 다시 그리므로(주소 ?subject=) 링크도 서버가 그때 만든다. 단원 트리와 함께 읽는다
  const [unitTree, practiceHref] = await Promise.all([getUnitTree(current.id), subjectHrefOf("practice", current.id)]);
  return <UploadWizard subjects={subjects} currentSubjectId={current.id} unitTree={unitTree} practiceHref={practiceHref} />;
}
