"use client";
import { useRouter } from "next/navigation";
import type { Subject } from "../../domain/types";

export function SubjectPicker({ subjects, current, basePath }: { subjects: Subject[]; current: string; basePath: string }) {
  const router = useRouter();
  return (
    <select
      className="input w-auto py-2 text-sm"
      value={current}
      onChange={(e) => {
        window.dispatchEvent(new CustomEvent("mcquiz:nav-start")); // 위쪽 진행 막대를 바로 켠다 (app/_ui/NavProgress)
        router.push(`${basePath}?subject=${e.target.value}`);
      }}
    >
      {subjects.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}
