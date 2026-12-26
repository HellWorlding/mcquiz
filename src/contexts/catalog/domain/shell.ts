import { LEARNING_MODES, type LearningMode, type ModeOverview } from "./category";
import { categoryParam } from "./mode-step";

/**
 * 틀(로딩 화면)에 쓰는 가벼운 공개 목록 (2026-12-26 결정: 늦으면 공개 과목 기준 틀을 먼저 보인다).
 * 입력은 공개 과목만 든 읽기 모델이다. 이름만 남기고 id·개수는 뺀다 — 틀이 미리 받는 크기를 줄이고,
 * 사람마다 다른 값(개수·제한 과목)은 진짜 화면이 그린다. 숨긴 과목이 틀에 잠깐 보이는 것은 허용(같은 결정).
 */
export type ShellCategory = { param: string; name: string | null; subjects: { label: string; name: string }[] };
export type ShellOverview = Record<LearningMode, ShellCategory[]>;

export function toShellOverview(overview: ModeOverview): ShellOverview {
  const out = {} as ShellOverview;
  for (const mode of LEARNING_MODES) {
    out[mode] = overview[mode].map((c) => ({ param: categoryParam(c), name: c.name, subjects: c.subjects.map((s) => ({ label: s.label, name: s.name })) }));
  }
  return out;
}

/** 모드 목록 틀이 그릴 단계. 진짜 단계(resolveModeStep)와 같은 건너뛰기를 따르되, 과목 하나로 바로 가는 경우는 그 과목 카드로 둔다 */
export type ShellStep = { kind: "categories"; categories: ShellCategory[] } | { kind: "subjects"; category: ShellCategory } | { kind: "unknown" };

export function shellStep(shell: ShellOverview | null, mode: string, cat: string | null | undefined): ShellStep {
  if (!shell || !(LEARNING_MODES as readonly string[]).includes(mode)) return { kind: "unknown" };
  const cats = shell[mode as LearningMode].filter((c) => c.subjects.length > 0);
  if (cat) {
    const c = cats.find((x) => x.param === cat);
    return c ? { kind: "subjects", category: c } : { kind: "unknown" };
  }
  if (cats.length === 0) return { kind: "unknown" };
  if (cats.length === 1) return { kind: "subjects", category: cats[0] };
  return { kind: "categories", categories: cats };
}
