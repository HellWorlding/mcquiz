import { err, type Result } from "@/shared/result";
import type { Subject, Visibility } from "../domain/types";
import { attempt, publicOnly, requireAdmin } from "./guards";
import type { CatalogDeps } from "./ports";

/** 과목 목록 (created_at 순). 활동 순 정렬은 Learning 의 subjectActivity 와 합쳐 화면에서 한다 */
export async function listSubjects(deps: CatalogDeps): Promise<Subject[]> {
  return deps.subjects.list(publicOnly(deps));
}

export async function getSubject(deps: CatalogDeps, id: string): Promise<Subject | null> {
  return deps.subjects.byId(id, publicOnly(deps));
}

/**
 * 과목별 문항 수 (보통 문항, 단원 없는 문항 포함). 문항이 없는 과목은 키가 없다(읽는 쪽이 0).
 * 조회 한 번으로 모든 과목을 센다 — 과목마다 questionCountsByUnit 을 부르지 않는다.
 * 게스트는 service role 로 읽으므로 RLS 가 거르지 않는다 → 공개 과목만 남긴다.
 */
export async function questionCountsBySubject(deps: CatalogDeps): Promise<Map<string, number>> {
  const [rows, visible] = await Promise.all([deps.subjects.questionCounts(), deps.user ? null : deps.subjects.list({ publicOnly: true })]);
  const allowed = visible && new Set(visible.map((s) => s.id));
  return new Map(rows.filter((r) => !allowed || allowed.has(r.subjectId)).map((r) => [r.subjectId, r.n]));
}

export async function createSubject(deps: CatalogDeps, name: string, visibility: Visibility): Promise<Result<Subject>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  const n = name.trim();
  if (!n) return err("과목 이름을 입력하세요.");
  if (visibility === "personal") return err("개인 과목은 만들 수 없습니다.");
  return attempt(() => deps.subjects.create(n, visibility === "restricted" ? "restricted" : "public"));
}

export async function setSubjectVisibility(deps: CatalogDeps, id: string, visibility: Visibility): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  if (visibility === "personal") return err("개인 과목으로 바꿀 수 없습니다.");
  return attempt(() => deps.subjects.setVisibility(id, visibility));
}

/** 모의고사 전용 켜기/끄기 (관리자). 켜면 일반 퀴즈는 learning 이 거부하고 과목 화면은 회차만 보인다 */
export async function setSubjectExamOnly(deps: CatalogDeps, input: { id: string; on: boolean }): Promise<Result<void>> {
  const g = await requireAdmin(deps);
  if (!g.ok) return g;
  return attempt(() => deps.subjects.setExamOnly(input.id, input.on));
}
