"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { TreeNode } from "@/shared/tree";
import type { Collection, Subject } from "@/contexts/catalog";
import { createCollectionAction, deleteCollectionAction } from "../actions";
import { useT } from "@/shared/i18n/client";
import { checkQuery } from "../check-question";

/** 문제 풀기 시작 화면의 묶음 탭: 묶음 목록(보기·풀기·삭제)과 새 묶음 만들기 */
export function CollectionsPanel({
  subject,
  collections,
  counts,
  user,
  includeCheck = false,
}: {
  subject: Subject;
  collections: TreeNode<Collection>[];
  counts: Record<string, number>;
  user: { id: string; isAdmin: boolean } | null;
  /** "개념 확인 포함" 거름망 (시작 화면이 갖는다) */
  includeCheck?: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [scope, setScope] = useState<"private" | "shared">("private");
  const [error, setError] = useState<string | null>(null);
  const flat: TreeNode<Collection>[] = [];
  const walk = (n: TreeNode<Collection>[]) => {
    for (const x of n) {
      flat.push(x);
      walk(x.children);
    }
  };
  walk(collections);

  const create = () => {
    setError(null);
    startTransition(async () => {
      const r = await createCollectionAction({ subjectId: subject.id, parentId: parentId || null, title, scope });
      if (!r.ok) setError(r.error);
      else {
        setTitle("");
        router.refresh();
      }
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {flat.length === 0 && (
        <p className="card text-muted">{t("start.no_collections")}</p>
      )}
      {flat.map((c) => (
        <div key={c.id} className="card flex items-center justify-between gap-2" style={{ marginLeft: c.depth * 12 }}>
          <div>
            <div className="font-semibold">
              {c.title}{" "}
              <span className={`badge ${c.scope === "shared" ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn"}`}>
                {c.scope === "shared" ? t("start.shared") : t("start.private")}
              </span>
            </div>
            <div className="text-sm text-muted">
              {t("common.count_questions", { n: counts[c.id] ?? 0 })}{c.children.length ? ` (+${c.children.length})` : ""}
            </div>
          </div>
          <div className="flex gap-1">
            <Link href={`/collections/${c.id}`} className="btn-secondary btn-sm">
              {t("start.view")}
            </Link>
            <Link href={`/quiz?collection=${c.id}&count=all&order=random${checkQuery(includeCheck)}`} className="btn-primary btn-sm">
              {t("common.solve")}
            </Link>
            {user && (user.isAdmin || c.createdBy === user.id) && (
              <button
                className="btn-danger btn-sm"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    await deleteCollectionAction(c.id);
                    router.refresh();
                  })
                }
              >
                {t("common.delete")}
              </button>
            )}
          </div>
        </div>
      ))}
      {user && (
        <div className="card flex flex-col gap-2">
          <div className="font-semibold">{t("start.new_collection")}</div>
          <input className="input" placeholder={t("start.collection_name")} value={title} onChange={(e) => setTitle(e.target.value)} />
          <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">{t("start.top_level")}</option>
            {flat.map((c) => (
              <option key={c.id} value={c.id}>
                {"　".repeat(c.depth)}
                {c.title}
              </option>
            ))}
          </select>
          {user.isAdmin && (
            <select className="input" value={scope} onChange={(e) => setScope(e.target.value as "private" | "shared")}>
              <option value="private">{t("start.private_opt")}</option>
              <option value="shared">{t("start.shared_opt")}</option>
            </select>
          )}
          {error && <p className="text-sm text-bad">{error}</p>}
          <button className="btn-secondary" disabled={pending || !title.trim()} onClick={create}>
            {t("start.create")}
          </button>
        </div>
      )}
    </div>
  );
}
