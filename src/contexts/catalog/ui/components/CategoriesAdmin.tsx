"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CATEGORY_NAME_MAX, SHORT_NAME_MAX, type Category } from "../../domain/category";
import type { Subject } from "../../domain/types";
import { createCategoryAction, deleteCategoryAction, moveCategoryAction, renameCategoryAction, setSubjectCategoryAction, setSubjectShortNameAction } from "../actions";

type Run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: (r: { ok: boolean; error?: string }) => void) => void;

/** 관리자: 대분류 만들기·이름·순서·지우기, 과목의 대분류 배정과 짧은 이름 */
export function CategoriesAdmin({ categories, subjects }: { categories: Category[]; subjects: Subject[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const countOf = (id: string) => subjects.filter((s) => s.categoryId === id).length;

  const run: Run = (fn, after) =>
    startTransition(async () => {
      const r = await fn();
      setMsg(r.ok ? null : (r.error ?? "실패"));
      setCreateError(null);
      after?.(r);
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">대분류 관리</h1>
      <p className="text-sm text-muted">대분류는 과목을 묶는 갈래입니다. 볼 수 있는 과목이 든 대분류만 학습자에게 보이고, 대분류가 없는 과목은 &quot;기타&quot;에 모입니다.</p>
      {msg && (
        <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
          {msg}
        </p>
      )}

      <section className="card flex flex-col gap-2">
        <h2 className="font-bold">대분류 {categories.length}개</h2>
        {categories.length === 0 ? (
          <p className="text-sm text-muted">아직 대분류가 없습니다. 아래에서 만드세요.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {categories.map((c, i) => (
              <CategoryRow key={`${c.id}:${c.name}`} category={c} count={countOf(c.id)} first={i === 0} last={i === categories.length - 1} pending={pending} run={run} />
            ))}
          </ul>
        )}
        <form
          className="mt-1 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // 성공했을 때만 비운다. 실패하면 입력을 그대로 두고 바로 아래에 까닭을 보여 준다
            run(
              () => createCategoryAction({ name }),
              (r) => (r.ok ? setName("") : setCreateError(r.error ?? "실패")),
            );
          }}
        >
          <input className="input" aria-label="새 대분류 이름" placeholder="새 대분류 이름" maxLength={CATEGORY_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn-primary shrink-0" disabled={pending || !name.trim()}>
            만들기
          </button>
        </form>
        {createError && (
          <p role="alert" className="text-sm text-bad">
            {createError}
          </p>
        )}
      </section>

      <section className="card flex flex-col gap-2">
        <h2 className="font-bold">과목 배정 · 짧은 이름</h2>
        <p className="text-sm text-muted">짧은 이름은 첫 화면의 이어서 줄과 과목 카드에 쓰입니다. 비우면 과목 이름을 그대로 씁니다.</p>
        {subjects.length === 0 ? (
          <p className="text-sm text-muted">과목이 없습니다.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {subjects.map((s) => (
              <SubjectRow key={`${s.id}:${s.shortName ?? ""}`} subject={s} categories={categories} pending={pending} run={run} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function CategoryRow({ category, count, first, last, pending, run }: { category: Category; count: number; first: boolean; last: boolean; pending: boolean; run: Run }) {
  const [name, setName] = useState(category.name);
  const changed = name.trim() !== category.name && name.trim() !== "";
  return (
    <li className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <input className="input" aria-label={`${category.name} 이름`} maxLength={CATEGORY_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
        <span className="badge shrink-0 bg-accent-soft text-accent">과목 {count}</span>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-1">
        <button className="btn-secondary btn-sm" aria-label={`${category.name} 이름 저장`} disabled={pending || !changed} onClick={() => run(() => renameCategoryAction({ id: category.id, name }))}>
          이름 저장
        </button>
        <button className="btn-ghost btn-sm" aria-label={`${category.name} 위로`} disabled={pending || first} onClick={() => run(() => moveCategoryAction({ id: category.id, direction: "up" }))}>
          ↑
        </button>
        <button className="btn-ghost btn-sm" aria-label={`${category.name} 아래로`} disabled={pending || last} onClick={() => run(() => moveCategoryAction({ id: category.id, direction: "down" }))}>
          ↓
        </button>
        <button
          className="btn-danger btn-sm"
          aria-label={`${category.name} 지우기`}
          disabled={pending}
          onClick={() => {
            if (confirm(`"${category.name}" 대분류를 지울까요?${count > 0 ? ` 과목 ${count}개는 지워지지 않고 대분류 없음(기타)이 됩니다.` : ""}`)) run(() => deleteCategoryAction({ id: category.id }));
          }}
        >
          지우기
        </button>
      </div>
    </li>
  );
}

function SubjectRow({ subject, categories, pending, run }: { subject: Subject; categories: Category[]; pending: boolean; run: Run }) {
  const [shortName, setShortName] = useState(subject.shortName ?? "");
  const changed = shortName.trim() !== (subject.shortName ?? "");
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-keep break-anywhere font-bold">{subject.name}</span>
        {subject.visibility === "restricted" && <span className="badge shrink-0 bg-background text-muted">제한</span>}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          className="input sm:w-56"
          aria-label={`${subject.name} 대분류`}
          value={subject.categoryId ?? ""}
          disabled={pending}
          onChange={(e) => run(() => setSubjectCategoryAction({ subjectId: subject.id, categoryId: e.target.value || null }))}
        >
          <option value="">대분류 없음 (기타)</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="flex min-w-0 flex-1 gap-2">
          <input className="input" aria-label={`${subject.name} 짧은 이름`} placeholder="짧은 이름 (비우면 과목 이름)" maxLength={SHORT_NAME_MAX} value={shortName} onChange={(e) => setShortName(e.target.value)} />
          <button className="btn-secondary btn-sm shrink-0" aria-label={`${subject.name} 짧은 이름 저장`} disabled={pending || !changed} onClick={() => run(() => setSubjectShortNameAction({ subjectId: subject.id, shortName }))}>
            저장
          </button>
        </div>
      </div>
    </li>
  );
}
