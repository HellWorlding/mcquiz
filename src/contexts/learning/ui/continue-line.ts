import { subjectAddress, subjectHref, type ModeOverview, type SubjectAddress } from "@/contexts/catalog";
import type { SubjectActivity } from "../domain/types";
import type { LatestLesson } from "../domain/lesson-progress";

/** 첫 화면 이어서 줄 한 줄: "모드 - 짧은 이름" 과 들어갈 주소 */
export type ContinueMode = "practice" | "exam" | "roadmap";
export type ContinueLine = { subjectId: string; mode: ContinueMode; label: string; href: string };

/** 이어서 줄 후보 과목: 홈 읽기 모델에서 그 과목이 어느 모드에 보이는지 */
/** address: 키워드 주소 앞부분 (주소 2/4). 없으면 옛 id 주소(지금 주소로 308)를 쓴다 */
export type ContinueSubject = { id: string; label: string; inPractice: boolean; inExam: boolean; inRoadmap: boolean; address?: SubjectAddress };

/** 과목 하나의 최근 기록 (기존 진행 중 퀴즈·응시 로더의 결과) */
export type ContinueRecord = {
  subject: ContinueSubject;
  lastAt: string;
  /** 가장 최근 응시 (만료된 미제출은 이미 확정된 상태) */
  sitting: { id: string; startedAt: string; submittedAt: string | null } | null;
  /** 이 과목에서 가장 최근에 읽은 레슨 (없으면 null) */
  lesson?: Pick<LatestLesson, "lessonId" | "updatedAt"> | null;
};

/** 응시 시각이 과목 마지막 활동과 이만큼 안이면 "마지막에 한 것은 모의고사" 로 본다 (제출 때 다른 기록이 조금 늦게 찍혀도) */
const EXAM_SLACK_MS = 5_000;

/** 홈 읽기 모델에서 로드맵·문제 풀기·모의고사에 보이는 과목. 이어서 줄은 이 목록 밖의 과목을 그리지 않는다 */
export function continueSubjects(overview: ModeOverview): Map<string, ContinueSubject> {
  const out = new Map<string, ContinueSubject>();
  for (const mode of ["roadmap", "practice", "exam"] as const) {
    for (const cat of overview[mode]) {
      for (const s of cat.subjects) {
        const cur = out.get(s.id) ?? { id: s.id, label: s.label, inPractice: false, inExam: false, inRoadmap: false, address: subjectAddress({ ...s, categoryId: cat.id }, cat.slug) };
        if (mode === "practice") cur.inPractice = true;
        else if (mode === "exam") cur.inExam = true;
        else cur.inRoadmap = true;
        out.set(s.id, cur);
      }
    }
  }
  return out;
}

/** 가장 최근에 읽은 레슨을 과목 활동에 합친다: 그 과목의 마지막 활동 시각이 더 이르면 레슨을 읽은 시각으로 올리고, 풀이 기록이 없는 과목이면 새로 넣는다 */
export function withLessonActivity(activity: SubjectActivity[], latest: Pick<LatestLesson, "subjectId" | "updatedAt"> | null): SubjectActivity[] {
  if (!latest) return activity;
  const found = activity.some((a) => a.subjectId === latest.subjectId);
  if (!found) return [...activity, { subjectId: latest.subjectId, weakCount: 0, attemptCount: 0, lastAt: latest.updatedAt }];
  return activity.map((a) => (a.subjectId === latest.subjectId && (!a.lastAt || Date.parse(latest.updatedAt) > Date.parse(a.lastAt)) ? { ...a, lastAt: latest.updatedAt } : a));
}

/** 최근 활동한 과목부터 limit 개 (활동 시각이 없거나 모드에 안 보이는 과목은 뺀다) */
export function recentSubjects(activity: SubjectActivity[], subjects: Map<string, ContinueSubject>, limit: number): { subject: ContinueSubject; lastAt: string }[] {
  return activity
    .filter((a): a is SubjectActivity & { lastAt: string } => !!a.lastAt && subjects.has(a.subjectId))
    .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))
    .slice(0, limit)
    .map((a) => ({ subject: subjects.get(a.subjectId)!, lastAt: a.lastAt }));
}

/**
 * 과목의 최근 기록으로 이어서 줄을 만든다.
 * 모드: 진행 중 응시(제출 전, 시간이 흐르는 것)가 있으면 무엇보다 먼저 모의고사 과목 화면으로 보낸다(팀장 결정).
 * 그 밖에는 한쪽 모드에만 보이면 그 모드, 둘 다면 마지막 활동이 응시였을 때 모의고사, 아니면 문제 풀기.
 * 주소: 문제로 바로 가지 않고 한 단계 위인 그 모드의 과목 화면으로 간다(2026-12-26 결정). 문제 풀기 과목 화면은 위쪽에
 * 끝내지 않은 퀴즈 목록이 있다. 모의고사 과목 화면은 진행 중 응시가 지난 응시 목록의 "진행 중" 줄로 보인다.
 * sitting 은 만료된 미제출이 이미 확정된 상태로 온다 — submittedAt 이 null 이면 진행 중이다.
 */
export function continueLine(r: ContinueRecord): ContinueLine | null {
  const { subject, sitting } = r;
  const href = (mode: ContinueMode, ...rest: string[]) =>
    subject.address ? subjectHref(mode, subject.address, ...rest) : [`/learn/${mode}`, subject.id, ...rest].join("/");
  if (!subject.inPractice && !subject.inExam && !subject.inRoadmap) return null;
  if (subject.inExam && sitting && sitting.submittedAt === null) return { subjectId: subject.id, mode: "exam", label: subject.label, href: href("exam") };
  // 마지막으로 한 것이 레슨 읽기·개념 확인이면 그 레슨으로 (개념 확인 풀이도 풀이 기록이라 시각이 조금 앞설 수 있다)
  const lessonAt = r.lesson ? Date.parse(r.lesson.updatedAt) : NaN;
  if (subject.inRoadmap && r.lesson && Number.isFinite(lessonAt) && lessonAt >= Date.parse(r.lastAt) - EXAM_SLACK_MS) {
    // 레슨의 단원 칸은 여기서 모른다 → `<과목>/lesson/<레슨 id>` 로 보내면 레슨 화면이 지금 주소로 넘긴다(단원 목록을 첫 화면에서 읽지 않으려고)
    return { subjectId: subject.id, mode: "roadmap", label: subject.label, href: href("roadmap", "lesson", r.lesson.lessonId) };
  }
  if (!subject.inPractice && !subject.inExam) return { subjectId: subject.id, mode: "roadmap", label: subject.label, href: href("roadmap") };
  const examAt = sitting ? Date.parse(sitting.submittedAt ?? sitting.startedAt) : NaN;
  const examLast = Number.isFinite(examAt) && examAt >= Date.parse(r.lastAt) - EXAM_SLACK_MS;
  const mode: ContinueMode = !subject.inPractice ? "exam" : !subject.inExam ? "practice" : examLast ? "exam" : "practice";
  return { subjectId: subject.id, mode, label: subject.label, href: href(mode) };
}
