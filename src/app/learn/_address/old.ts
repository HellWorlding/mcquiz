import "server-only";
import { subjectHref, unitSegments, type LearningMode } from "@/contexts/catalog";
import { lessonHref, summaryUnitHref } from "@/contexts/curriculum";
import { getAuthUser } from "@/contexts/access/server";
import { listUnits, loadModeStep, resolveAddress } from "@/contexts/catalog/ui/loaders";
import { resolveLesson } from "@/contexts/curriculum/ui/loaders";
import { loadHidden } from "@/contexts/learning/ui/loaders";
import { firstParam, modeStepTarget, oldTailOf, queryOf, withUnits, type SearchParams } from "./decide";
import { leaveToPage, type OldAddressDecision, type OldForm } from "./old-form";

/**
 * 옛 주소 → 넘길 곳 (주소 2/4, DB 를 읽는다). proxy 의 판정 처리기와 화면 안의 넘김(locate.ts)이 같이 쓴다.
 * 읽기는 요청 사용자의 세션(RLS) 또는 게스트 정의자 함수 — 읽을 수 없는 과목은 없는 것과 같다(missing).
 * failed = DB 오류(처리기는 화면으로 넘기고, 화면은 "불러오지 못했습니다").
 */
export type OldTarget = OldAddressDecision | { action: "failed" };

const moved = (location: string, status: 307 | 308 = 308): OldTarget => ({ action: "redirect", location, status });

/**
 * 옛 uuid 과목 주소 `/learn/<모드>/<과목 id>[/print | /lesson/<id> | /unit/<id>]`.
 * false = 옛 모양이 아니거나 첫 칸이 읽을 수 있는 과목이 아니다(새 주소·키워드가 빈 대분류의 id 칸으로 다룬다)
 */
export async function oldSubjectTarget(mode: LearningMode, subjectId: string, rest: readonly string[], sp: SearchParams): Promise<OldTarget | false> {
  const tail = oldTailOf(mode, subjectId, rest, sp);
  if (!tail) return false;
  const r = await resolveAddress({ category: "", subject: subjectId });
  if (!r.ok) return { action: "failed" };
  if (!r.data) return false;
  if (tail.kind === "missing") return { action: "missing" };
  const id = r.data.subject.id;
  const base = subjectHref(mode, r.data.address);
  if (tail.kind === "subject") return moved(`${base}${queryOf(sp)}`);
  if (tail.kind === "print") return moved(`${base}/print${queryOf(sp)}`);
  const units = await listUnits(id).catch(() => null);
  if (!units) return { action: "failed" };
  if (tail.kind === "lesson") {
    // 레슨 표는 게스트에게 닫혀 있다 → 화면이 로그인으로 보낸다(예전과 같은 순서)
    if (!(await getAuthUser())) return { action: "next" };
    const l = await resolveLesson(null, tail.id);
    if (!l.ok) return { action: "failed" };
    if (!l.data || l.data.lesson.subjectId !== id) return { action: "missing" };
    const segs = withUnits(unitSegments(units, l.data.lesson.unitId));
    return segs ? moved(lessonHref(base, segs, l.data.lesson, queryOf(sp))) : { action: "missing" };
  }
  const segs = withUnits(unitSegments(units, tail.id));
  return segs ? moved(`${summaryUnitHref(base, segs)}${queryOf(sp, tail.drop)}`) : { action: "missing" };
}

/** 모드 목록 단계 (ModeStepPage 와 같은 판단): 대분류 칸(segment) 또는 옛 ?cat= (legacy) */
async function modeStepDecision(mode: LearningMode, input: { segment?: string; legacy?: string }, sp: SearchParams): Promise<OldTarget> {
  const user = await getAuthUser();
  const editing = !!user && firstParam(sp.edit) === "hide";
  const step = await loadModeStep(mode, input.segment ?? input.legacy, user ? loadHidden() : undefined, { noSkip: editing });
  if (!step.ok) return { action: "failed" };
  const target = modeStepTarget(mode, { ...input, editing, sp }, step.data);
  if (target === "missing") return { action: "missing" };
  // 지금 칸이면(키워드가 빈 대분류의 id 칸) 화면이 그린다
  return target ? moved(target.to, target.permanent ? 308 : 307) : { action: "next" };
}

/** proxy 판정: 옛 모양 하나 → 넘김(308, 과목 하나 건너뛰기·숨기기 모드는 307) · 없음(404) · 화면에 맡김 */
export async function decideOldForm(form: OldForm, sp: SearchParams): Promise<OldAddressDecision> {
  // 로드맵 게스트는 과목을 보지 않고 화면에 맡긴다(화면이 로그인으로) — proxy 도 먼저 거르지만 처리기도 지킨다
  if (leaveToPage(form, !!(await getAuthUser()))) return { action: "next" };
  const out = await decide(form, sp);
  return out.action === "failed" ? { action: "next" } : out;
}

async function decide(form: OldForm, sp: SearchParams): Promise<OldTarget> {
  if (form.kind === "subjects") {
    const r = await resolveAddress({ category: "", subject: form.segment });
    if (!r.ok) return { action: "failed" };
    return r.data ? moved(subjectHref(r.data.subject.examOnly ? "exam" : "practice", r.data.address)) : { action: "missing" };
  }
  if (form.kind === "category") return modeStepDecision(form.mode, { legacy: form.cat }, sp);
  const subject = await oldSubjectTarget(form.mode, form.id, form.rest, sp);
  if (subject) return subject;
  // 과목이 아니다: 꼬리 없는 한 칸이면 대분류 id 로 본다(과목 → 대분류 → 404)
  if (form.rest.length === 0) return modeStepDecision(form.mode, { segment: form.id }, sp);
  // 꼬리가 있으면 새 주소일 수도 있다(키워드가 빈 대분류의 id 칸 + 과목 키워드 print·lesson·unit) — 그 과목이 있으면 화면에 맡기고, 없으면 404
  const asNew = await resolveAddress({ category: form.id, subject: form.rest[0] });
  if (!asNew.ok) return { action: "failed" };
  return asNew.data ? { action: "next" } : { action: "missing" };
}
