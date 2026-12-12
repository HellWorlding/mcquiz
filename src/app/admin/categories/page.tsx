import { listCategories, listSubjects } from "@/contexts/catalog/ui/loaders";
import { CategoriesAdmin } from "@/contexts/catalog/ui/components/CategoriesAdmin";

export const metadata = { title: "대분류 관리" };

export default async function CategoriesAdminPage() {
  const [categories, subjects] = await Promise.all([listCategories(), listSubjects()]);
  // 개인 과목은 원 과목의 대분류를 따르므로 배정 목록에 넣지 않는다
  return <CategoriesAdmin categories={categories} subjects={subjects.filter((s) => s.visibility !== "personal")} />;
}
