import { notFound } from "next/navigation";
import { requireUser } from "@/contexts/access/server";
import { getCollection, listCollectionQuestions } from "@/contexts/catalog/ui/loaders";
import { CollectionView } from "@/contexts/catalog/ui/components/CollectionView";

export default async function CollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const collection = await getCollection(id);
  if (!collection) notFound();
  const questionsR = await listCollectionQuestions(id);
  if (!questionsR.ok) return <p role="alert" className="card text-bad">묶음의 문항을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요. ({questionsR.error})</p>;
  return <CollectionView collection={collection} questions={questionsR.data} canEdit={user.isAdmin || collection.createdBy === user.id} />;
}
