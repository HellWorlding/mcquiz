import { err, ok, type Result } from "@/shared/result";

/** 대분류: 과목을 묶는 갈래. 권한 칸이 없고, 읽을 수 있는 과목이 든 대분류만 보인다 (D-049) */
export type Category = { id: string; name: string; sort: number; createdAt: string; /** 주소 키워드 (아직 안 채웠으면 null) */ slug?: string | null };

/** 학습 모드: 첫 화면 2x2 에서 고르는 네 가지 */
export type LearningMode = "roadmap" | "summary" | "practice" | "exam";
export const LEARNING_MODES: readonly LearningMode[] = ["roadmap", "summary", "practice", "exam"];
export const isLearningMode = (v: unknown): v is LearningMode => typeof v === "string" && (LEARNING_MODES as readonly string[]).includes(v);

export const CATEGORY_NAME_MAX = 40;
export const SHORT_NAME_MAX = 40;

/** 읽기 모델 한 줄 = (모드, 그 모드에서 보이는 과목). catalog.mode_overview / guest_mode_overview 의 행 */
export type ModeOverviewRow = {
  mode: LearningMode;
  /** null 이면 대분류 없음("기타") */
  categoryId: string | null;
  categoryName: string | null;
  categorySort: number | null;
  subjectId: string;
  subjectName: string;
  shortName: string | null;
  visibility: string;
  examOnly: boolean;
  /** 그 모드의 내용 수 (practice 문항 수, exam 세트 수, roadmap 게시 레슨 수, summary 게시 요약 수) */
  contentCount: number;
  /** 주소 키워드 (아직 안 채웠으면 null) */
  categorySlug?: string | null;
  subjectSlug?: string | null;
};

export type ModeSubject = { id: string; name: string; shortName: string | null; label: string; visibility: string; examOnly: boolean; contentCount: number; slug?: string | null };
/** id 가 null 인 묶음은 대분류 없는 과목("기타")이며 항상 맨 뒤 */
export type ModeCategory = { id: string | null; name: string | null; subjects: ModeSubject[]; slug?: string | null };
export type ModeOverview = Record<LearningMode, ModeCategory[]>;

/** 화면에 쓰는 과목 이름: 짧은 이름이 있으면 그것, 없으면 과목 이름 */
export function subjectLabel(s: { name: string; shortName?: string | null }): string {
  return s.shortName?.trim() || s.name;
}

export function validateCategoryName(raw: string): Result<string> {
  const name = raw.trim();
  if (!name) return err("대분류 이름을 입력하세요.");
  if ([...name].length > CATEGORY_NAME_MAX) return err(`대분류 이름은 ${CATEGORY_NAME_MAX}자까지입니다.`);
  return ok(name);
}

/** 빈 문자열은 "짧은 이름 없음"(null) */
export function validateShortName(raw: string | null): Result<string | null> {
  const name = (raw ?? "").trim();
  if (!name) return ok(null);
  if ([...name].length > SHORT_NAME_MAX) return err(`짧은 이름은 ${SHORT_NAME_MAX}자까지입니다.`);
  return ok(name);
}

/**
 * 읽기 모델 행을 모드 → 대분류 → 과목으로 묶는다.
 * 과목이 없는 대분류는 행이 없으므로 저절로 빠진다. 대분류는 sort·이름 순, "기타"는 맨 뒤, 과목은 받은 순서 그대로.
 */
export function groupModeOverview(rows: ModeOverviewRow[]): ModeOverview {
  const out: ModeOverview = { roadmap: [], summary: [], practice: [], exam: [] };
  const sortOf = new Map<string, number>();
  for (const r of rows) {
    const list = out[r.mode];
    if (!list) continue;
    let cat = list.find((c) => c.id === r.categoryId);
    if (!cat) {
      cat = { id: r.categoryId, name: r.categoryName, subjects: [], slug: r.categorySlug ?? null };
      list.push(cat);
      if (r.categoryId) sortOf.set(r.categoryId, r.categorySort ?? 0);
    }
    if (cat.subjects.some((s) => s.id === r.subjectId)) continue;
    cat.subjects.push({
      id: r.subjectId,
      name: r.subjectName,
      shortName: r.shortName,
      label: subjectLabel({ name: r.subjectName, shortName: r.shortName }),
      visibility: r.visibility,
      examOnly: r.examOnly,
      contentCount: r.contentCount,
      slug: r.subjectSlug ?? null,
    });
  }
  for (const mode of LEARNING_MODES) {
    out[mode].sort((a, b) => {
      if (a.id === null || b.id === null) return a.id === b.id ? 0 : a.id === null ? 1 : -1;
      return (sortOf.get(a.id) ?? 0) - (sortOf.get(b.id) ?? 0) || (a.name ?? "").localeCompare(b.name ?? "", "ko");
    });
  }
  return out;
}

/** 그 모드에 볼 수 있는 내용이 있는가 (없으면 홈에서 "준비 중") */
export function modeHasContent(overview: ModeOverview, mode: LearningMode): boolean {
  return overview[mode].some((c) => c.subjects.length > 0);
}
