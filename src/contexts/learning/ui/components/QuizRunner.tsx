"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { QuizChoice as Choice, QuizQuestion as QuestionWithChoices, ResumeState, SessionAnswer } from "../../domain/types";
import { hashString, shuffled } from "../../domain/shuffle";
import { firstUnansweredIndex, isAnswered, unansweredCount, visibleMarks } from "../../domain/runner";
import { acceptAddressSnapshot, listHashOf, snapshotKey, type QuizSnapshot } from "../../domain/snapshot";
import { afterFailedSend, confusedSync, dropUnsent, isFinalRecordError, setUnsentConfused, type UnsentAttempt } from "../../domain/unsent-attempts";
import { readSnapshot, removeSnapshot, tabStore, writeSnapshot } from "../snapshot-store";
import { choiceMark, cleanPicks, correctOrdsOf, gradeQuiz, pendingPicksOf, pickChoice, pickTarget, shortcutIndex } from "../choice-pick";
import { dismissQuestionsAction, recordAttemptAction, saveProgressAction, saveQuestionAction, setConfusedAction, startSessionAction, undismissQuestionsAction } from "../actions";
import { QuestionBadges, SourceQuote } from "@/shared/ui/QuestionMeta";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { EvidencePanel, ChatDock, type ChatDockQuestion } from "@/contexts/knowledge/ui";
import { cleanExplanation } from "@/shared/labels";
import { NoteBox } from "./NoteBox";
import { useT } from "@/shared/i18n/client";
import { ReportButton } from "./ReportModal";
import { SlowToast, useSlowRequests } from "./PendingFeedback";
import { quizSessionHref, sessionIdOfAddress } from "../quiz-address";

const pts = (q: QuestionWithChoices) => (q.points && q.points > 0 ? q.points : 1);

/** 메모에 붙여 넣을 글: 문항 해설 + 근거만 */
function explanationText(q: QuestionWithChoices): string | null {
  const parts: string[] = [];
  if (q.explanation) parts.push(q.explanation);
  if (q.source_quote) parts.push(`근거${q.source_page ? ` (책 p.${q.source_page})` : ""}: ${q.source_quote}`);
  const t = parts.filter(Boolean).join("\n\n");
  return t || null;
}
import type { VariantSlot } from "../variant-slot";

/** AI 채팅에 넘기는 문항 모양 (Knowledge 의 ChatDockQuestion) */
const toChatQuestion = (q: QuestionWithChoices): ChatDockQuestion => ({ id: q.id, prompt: q.prompt, explanation: q.explanation, correctChoice: q.correct_choice, choices: q.choices.map((c) => ({ ord: c.ord, text: c.text, isCorrect: c.is_correct })), format: formatOf(q) });

type Props = {
  questions: QuestionWithChoices[];
  title: string;
  subjectId: string | null;
  isGuest: boolean;
  /** 게스트 체험 문항 수 (로그인은 null) */
  guestLimit?: number | null;
  /** 오늘 체험을 이미 써서 잠김 */
  guestLocked?: boolean;
  /** 퀴즈를 만들 수 없는 이유(서버 문구). 빈 화면에서 quiz.empty 대신 보인다 */
  error?: string | null;
  /** 게스트 체험 쿠키용 퀴즈 키 */
  guestQuizKey?: string;
  /** 퀴즈 주소 키 (모든 사용자). 탭 스냅샷 키에 쓴다. 없으면 guestQuizKey */
  quizKey?: string;
  isAdmin?: boolean;
  backHref: string;
  /** 선지 셔플 seed. 서버에서 만들어 넘겨야 hydration 이 어긋나지 않는다 */
  seed: number;
  /** 이어서 풀기 */
  resume: ResumeState | null;
  /** 내 메모 (question_id → content) */
  notes?: Record<string, string>;
  /** 이미 저장함에 직접 넣어 둔 문항 */
  savedIds?: string[];
  /** unit_id → "3강 - 기초" 같은 단원 라벨 */
  unitLabels?: Record<string, string>;
  /** 헷갈림을 켠 채로 시작할 문항 (다시 끄기 전까지 유지) */
  confusedIds?: string[];
  /** question_id → 원래 문항 번호 "단원번호.문항번호" */
  questionNumbers?: Record<string, string>;
  /** 결과 화면에서 고른 문항으로 변형 문항을 만드는 버튼 (src/app 이 꽂는다. 없으면 숨김) */
  VariantButton?: VariantSlot;
};

// 문항별 스톱워치(0초부터 올라간다). 모의고사(제한 시간) 모드는 나중에 이 값 위에 얹는다
const TIMER_KEY = "mcquiz.stopwatch";
const TIMER_CAP = 600; // 10분 넘으면 "10분+" 로 멈춘다. 합계도 문항마다 10분으로 잘라 더한다

const STRIKE_KEY = "mcquiz.strike"; // 선지 지우기 모드 (기본 꺼짐)

// 화면 설정은 기기에 기억한다 (localStorage). 같은 탭에서 바꾸면 storage 이벤트를 직접 쏴서 갱신한다
const subscribePref = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};
const readPref = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "on";
  } catch {
    return fallback;
  }
};
const writePref = (key: string, on: boolean) => {
  try {
    localStorage.setItem(key, on ? "on" : "off");
    window.dispatchEvent(new Event("storage"));
  } catch {
    // 저장소를 못 쓰면 바꾸지 못한다
  }
};
const readTimerPref = () => readPref(TIMER_KEY, true);
const readStrikePref = () => readPref(STRIKE_KEY, false);

/** 누적 시간: "12:34" 또는 "1:02:03" */
function formatTotal(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** "1:05" / "5분+" */
function formatElapsed(sec: number, cap: string): string {
  if (sec >= TIMER_CAP) return cap;
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

type Answer = {
  selectedOrds: number[]; // 원본 선지 번호 (빈 목록 = 안 고름)
  isCorrect: boolean | null;
  confused: boolean;
  attemptId: string | null;
  /** 응답을 아직 받지 못한 자기 기록의 키 (보내는 중이거나 보내지 못한 줄에 있다) */
  recordKey?: string;
};

/** 답 기록 요청의 결과: 서버 기록 id, 또는 실패해 줄에 남은 기록 키 */
type SendResult = { attemptId: string | null } | { unsentKey: string };

/** 기록 키 (화면이 요청마다 만든다) */
function newRecordKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** 선지는 해설과 함께 객체째로 섞는다 (번호로 해설을 잇지 않는다) */
function shuffleChoices(q: QuestionWithChoices, salt: number): Choice[] {
  return shuffled(q.choices, hashString(q.id) ^ salt);
}

const subscribeNone = () => () => {};

/**
 * 화면을 열 때 만드는 세션 요청 (주소 4/4). 키 = 주소 키·문항 목록·seed. 같은 화면이 두 번 마운트돼도(StrictMode·빠른 재마운트)
 * 끝나기 전의 요청을 함께 기다려 세션은 하나다. 끝나면 지운다 — 그 뒤에 다시 마운트되면 탭 스냅샷의 세션 id 로 이어 간다
 */
const startingSessions = new Map<string, Promise<string | null>>();

/**
 * 풀이 화면. 뒤로가기·새로고침으로 다시 조립돼도 이어 풀도록 진행 상태를 탭 저장소에 스냅샷으로 남긴다 (D-021).
 * 스냅샷은 브라우저에서만 읽을 수 있어 hydration 이 끝난 뒤 한 번 다시 그린다 (key 로 새로 마운트 → 초기값이 스냅샷).
 * 클라이언트 이동(뒤로가기 포함)으로 열리면 처음부터 스냅샷으로 시작한다.
 */
export function QuizRunner(props: Props) {
  const hydrated = useSyncExternalStore(subscribeNone, () => true, () => false);
  const search = useSearchParams();
  // 세션 주소 /quiz/<uuid> (주소 4/4) 또는 옛 /quiz?session=<id>
  const urlSession = sessionIdOfAddress(usePathname(), search);
  return <QuizRunnerInner key={hydrated ? "client" : "server"} {...props} hydrated={hydrated} urlSession={urlSession} />;
}

function QuizRunnerInner({ questions: initial, title, subjectId, isGuest, guestLimit = null, guestLocked = false, error = null, guestQuizKey = "", quizKey: quizKeyProp, isAdmin = false, backHref, seed, resume, notes = {}, savedIds: initialSaved = [], unitLabels = {}, confusedIds = [], questionNumbers = {}, VariantButton, hydrated, urlSession }: Props & { hydrated: boolean; urlSession: string | null }) {
  const t = useT();
  const quizKey = quizKeyProp ?? guestQuizKey;
  // 탭 스냅샷: 서버 세션(resume)보다 우선한다 (이 탭에서 가장 최근 상태). 문항 목록이 다르면 키가 달라 쓰지 않는다
  const [restored] = useState<QuizSnapshot | null>(() => {
    if (!hydrated || initial.length === 0) return null;
    const store = tabStore();
    if (!store) return null;
    const ids = initial.map((x) => x.id);
    const sid = resume?.id ?? urlSession;
    const snap = readSnapshot(store, snapshotKey({ sessionId: sid, quizKey }, ids), listHashOf(ids), ids.length);
    // 주소로 열었는데 스냅샷에 세션이 있으면 같은 seed 일 때만 (첫 저장 직후 새로고침, D-026)
    return sid ? snap : acceptAddressSnapshot(snap, seed);
  });
  // 복수 정답 문항에서 정답 수만큼 고르기 전의 "고르는 중" 선지 (문항 id → 원래 ord). 탭 스냅샷 글에 picks 로 함께 적어 복원한다
  const [pending, setPending] = useState<Record<string, number[]>>(() => {
    const store = restored ? tabStore() : null;
    if (!store) return {};
    try {
      return pendingPicksOf(store.getItem(snapshotKey({ sessionId: resume?.id ?? urlSession, quizKey }, initial.map((x) => x.id))));
    } catch {
      return {};
    }
  });
  // 주소(?subject=…&seed=)로 연 화면인지. 세션이 생긴 뒤에도 주소 키에 사본을 남긴다 (D-026)
  const [fromAddress] = useState(() => !resume && !urlSession);
  const [questions, setQuestions] = useState(initial);
  const [idx, setIdx] = useState(restored?.idx ?? resume?.position ?? 0);
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => {
    if (restored) return restored.answers;
    const out: Record<string, Answer> = {};
    for (const [qid, a] of Object.entries(resume?.answers ?? {})) out[qid] = { ...a, attemptId: null };
    // 헷갈림은 다시 끄기 전까지 유지: 지난 풀이에서 켜 둔 문항은 켠 채로 시작한다 (답을 고르면 새 풀이에 이어진다)
    for (const qid of confusedIds) out[qid] = out[qid] ? { ...out[qid], confused: true } : { selectedOrds: [], isCorrect: null, confused: true, attemptId: null };
    return out;
  });
  const [sessionId, setSessionId] = useState<string | null>(restored?.sessionId ?? resume?.id ?? null);
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(initialSaved));
  // 결과 화면 "다시 볼 문항" 필터
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  // 결과 화면에서 저장함에서 뺀 문항. 목록에서 사라지고, 되돌리기로 복구할 수 있다
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set(restored?.dismissed ?? []));
  const [dismissBusy, setDismissBusy] = useState(false);
  // 선지 지우기(소거법): "문항id:선지ord" 집합. 서버엔 저장하지 않고 탭 스냅샷으로만 복원된다
  const [struck, setStruck] = useState<Set<string>>(() => new Set(restored?.struck ?? []));
  const toggleStrike = (qid: string, ord: number) => {
    const k = `${qid}:${ord}`;
    // 고르는 중인 선지를 지우면 고름도 푼다
    if (!struck.has(k)) setPending((p) => (p[qid]?.includes(ord) ? { ...p, [qid]: p[qid].filter((o) => o !== ord) } : p));
    setStruck((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  };
  // 문항별 타이머(초). 답을 고르면 멈추고, 5분이 넘으면 "5분+" 로 멈춘다. 숨기기는 기기에 기억
  const [elapsed, setElapsed] = useState<Record<string, number>>(() => {
    if (restored) return restored.elapsed;
    // 이어서 풀기: 세션에 저장해 둔 문항별 시간을 되살린다
    const out: Record<string, number> = {};
    for (const [qid, a] of Object.entries(resume?.answers ?? {})) if (a.elapsedSec) out[qid] = Math.min(TIMER_CAP, a.elapsedSec);
    return out;
  });
  const elapsedRef = useRef(elapsed);
  useEffect(() => {
    elapsedRef.current = elapsed;
  }, [elapsed]);
  const timerOn = useSyncExternalStore(subscribePref, readTimerPref, () => true);
  const toggleTimer = () => writePref(TIMER_KEY, !timerOn);
  // 선지 지우기 모드: 켜면 선지 왼쪽에 × 칸이 생긴다
  const strikeOn = useSyncExternalStore(subscribePref, readStrikePref, () => false);
  const toggleStrikeMode = () => writePref(STRIKE_KEY, !strikeOn);
  // 우하단 AI 채팅 모달. 결과 화면에서는 고른 문항(chatTarget)으로 연다
  const [chatOpen, setChatOpen] = useState(false);
  const [chatTarget, setChatTarget] = useState<QuestionWithChoices | null>(null);
  const askAbout = (x: QuestionWithChoices) => {
    setChatTarget(x);
    setChatOpen(true);
  };
  /** 화면에 보이는 저장·헷갈림: 빼기 상태면 둘 다 꺼진 것으로 (밑의 값은 두므로 되돌리면 돌아온다) */
  const marksOf = (id: string) => visibleMarks(savedIds.has(id), !!answers[id]?.confused, dismissed.has(id));
  /** 빼기 상태에서 저장·헷갈림을 켜면 빼기를 되돌린다 (DB 의 dismissed 표시도 지운다) */
  const autoUndismiss = (id: string) => {
    if (!dismissed.has(id)) return;
    setDismissed((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    undismissQuestionsAction([id])
      .then((r) => {
        if (!r.ok) setSyncError(true);
      })
      .catch(() => setSyncError(true));
  };
  /** 저장함 토글 (풀이 화면·결과 화면 공용) */
  const toggleSave = (id: string) => {
    const next = !marksOf(id).saved;
    setSavedIds((s) => {
      const n = new Set(s);
      if (next) n.add(id);
      else n.delete(id);
      return n;
    });
    if (next) autoUndismiss(id);
    saveQuestionAction(id, next).catch(() => setSyncError(true));
  };
  /** 결과 화면: 저장함에서 빼기 (틀림·헷갈림·저장 표시를 지금 시점 이전 것으로 묻는다) */
  const dismissMany = (ids: string[]) => {
    if (ids.length === 0 || dismissBusy) return;
    setDismissBusy(true);
    dismissQuestionsAction(ids)
      .then((r) => {
        if (r.ok) setDismissed((s) => new Set([...s, ...ids]));
        else setSyncError(true);
      })
      .catch(() => setSyncError(true))
      .finally(() => setDismissBusy(false));
  };
  const undoDismiss = (only?: string[]) => {
    const ids = only ?? [...dismissed];
    if (ids.length === 0 || dismissBusy) return;
    setDismissBusy(true);
    undismissQuestionsAction(ids)
      .then((r) => {
        if (r.ok)
          setDismissed((s) => {
            const n = new Set(s);
            for (const id of ids) n.delete(id);
            return n;
          });
        else setSyncError(true);
      })
      .catch(() => setSyncError(true))
      .finally(() => setDismissBusy(false));
  };
  const sessionRef = useRef<string | null>(restored?.sessionId ?? resume?.id ?? null);
  const saving = useRef<Promise<void> | null>(null);
  // 서버 저장 실패(대개 새 버전 배포 직후 옛 화면이 서버를 부른 경우). 화면은 깨뜨리지 않고 안내만 띄운다
  const [syncError, setSyncError] = useState(false);
  /** 답 기록 요청(recordAttempt·헷갈림). 화면은 먼저 채점해 보이므로 버튼은 그대로 두고, 한 요청이 10초 넘게 안 끝나면 아래 "응답이 늦어요" (2026-12-29 시안) */
  const { slow, track } = useSlowRequests();

  // 보내지 못한 풀이 기록 (답 기록 요청이 실패한 것, 2026-12-29 사건). 다음 기록·저장·온라인 복귀·화면 다시 보이기·새로고침 뒤에 다시 보낸다.
  // ref 는 비동기 흐름이 곧바로 읽는 값, state 는 탭 스냅샷에 적는 값
  const unsentRef = useRef<UnsentAttempt[]>(restored?.unsent ?? []);
  const [unsent, setUnsent] = useState<UnsentAttempt[]>(() => restored?.unsent ?? []);
  const changeUnsent = useCallback((f: (l: UnsentAttempt[]) => UnsentAttempt[]) => {
    unsentRef.current = f(unsentRef.current);
    setUnsent(unsentRef.current);
  }, []);
  /** 다시 보내다 횟수를 넘겨 버린 기록이 있었는지 — 그러면 안내(새로고침 권유)를 내리지 않는다 */
  const gaveUpRef = useRef(false);
  /** 보내는 중인 기록 (키 → 결과). 같은 기록을 동시에 두 번 보내지 않는다 */
  const sendingRef = useRef(new Map<string, Promise<SendResult>>());
  /**
   * 기록 하나를 보낸다. 성공하면 줄에서 지우고 답에 attemptId 를 채운다. 입력·대상 오류(ok:false)는 버리고 안내 없음,
   * 예외(네트워크·서버 액션 못 찾음)와 그 밖의 ok:false 는 줄에 남기고 안내 — 기록당 MAX_SEND_TRIES 번 넘으면 버리고 안내는 유지
   */
  const sendAttempt = useCallback(
    (rec: UnsentAttempt): Promise<SendResult> => {
      const running = sendingRef.current.get(rec.key);
      if (running) return running;
      const run = async (): Promise<SendResult> => {
        let r: Awaited<ReturnType<typeof recordAttemptAction>> | null;
        try {
          r = await track(recordAttemptAction({ questionId: rec.questionId, selectedOrds: rec.selectedOrds, confused: rec.confused, elapsedSec: rec.elapsedSec }));
        } catch {
          r = null;
        }
        const wasQueued = unsentRef.current.some((x) => x.key === rec.key);
        // 다시 보낸 기록까지 모두 끝났으면(횟수를 넘겨 버린 것 없이) 안내를 내린다
        const settleNotice = () => {
          if (wasQueued && unsentRef.current.length === 0 && !gaveUpRef.current) setSyncError(false);
        };
        if (!r?.ok) {
          const after = afterFailedSend(unsentRef.current, rec, r && isFinalRecordError(r.error) ? "final" : "retry");
          changeUnsent(() => after.list);
          if (after.gaveUp) gaveUpRef.current = true;
          if (after.notice) setSyncError(true);
          else settleNotice();
          return { unsentKey: rec.key };
        }
        const id = r.data;
        if (wasQueued) changeUnsent((l) => dropUnsent(l, rec.key));
        setAnswers((s) => {
          const cur = s[rec.questionId];
          if (cur?.recordKey !== rec.key) return s;
          return { ...s, [rec.questionId]: { selectedOrds: cur.selectedOrds, isCorrect: cur.isCorrect, confused: cur.confused, attemptId: id ?? cur.attemptId } };
        });
        settleNotice();
        return { attemptId: id };
      };
      const p = run();
      sendingRef.current.set(rec.key, p);
      void p.finally(() => sendingRef.current.delete(rec.key));
      return p;
    },
    [track, changeUnsent],
  );
  /** 줄에 남은 기록을 다시 보낸다. 보내는 중인 것은 건너뛰고, 화면이 숨겨지는 중에는 보내지 않는다(닫히며 끊기면 서버 반영 여부를 모른다) */
  const flushUnsent = useCallback(() => {
    if (isGuest || document.visibilityState === "hidden") return;
    for (const rec of unsentRef.current) if (!sendingRef.current.has(rec.key)) void sendAttempt(rec);
  }, [isGuest, sendAttempt]);

  /** 새로 생긴 세션을 이 화면의 세션으로 삼는다: 주소를 /quiz/<세션> 으로 (라우터 이동 없이, D-021) */
  const adoptSession = useCallback(
    (id: string, ids: string[]) => {
      sessionRef.current = id;
      setSessionId(id);
      // 세션이 생기면 주소 키 스냅샷은 지운다 (같은 주소로 새로 시작할 때 옛 상태가 끼어들지 않게). 이후는 세션 키로 저장된다
      const store = tabStore();
      if (store) removeSnapshot(store, snapshotKey({ sessionId: null, quizKey }, ids));
      try {
        const path = window.location.pathname;
        if (path === "/quiz" || path.startsWith("/quiz/")) window.history.replaceState(window.history.state, "", quizSessionHref(id));
      } catch {
        // 주소 교체 실패는 무시
      }
    },
    [quizKey],
  );

  /** 진행 상태를 DB 에 저장 (게스트는 건너뜀). 호출 순서를 지키려고 직렬화한다. */
  const persist = useCallback(
    (qs: QuestionWithChoices[], pos: number, ans: Record<string, Answer>, finished: boolean) => {
      if (isGuest) return;
      flushUnsent();
      const compact: Record<string, SessionAnswer> = {};
      const times = elapsedRef.current;
      for (const [qid, a] of Object.entries(ans)) compact[qid] = { selectedOrds: a.selectedOrds, isCorrect: a.isCorrect, confused: a.confused, elapsedSec: times[qid] ?? 0 };
      // 아직 답하지 않았지만 시간이 쌓인 문항도 시간만 저장해 둔다 (이어서 풀 때 전체 시간 보존)
      for (const [qid, sec] of Object.entries(times)) if (!(qid in compact) && sec > 0) compact[qid] = { selectedOrds: [], isCorrect: null, confused: false, elapsedSec: sec };
      const run = async () => {
        let r: Awaited<ReturnType<typeof saveProgressAction>>;
        try {
          r = await saveProgressAction({
            sessionId: sessionRef.current,
            subjectId,
            title,
            questionIds: qs.map((q) => q.id),
            position: pos,
            answers: compact,
            finished,
          });
        } catch {
          setSyncError(true);
          return;
        }
        if (!r.ok) setSyncError(true);
        if (r.ok && r.data && !sessionRef.current) adoptSession(r.data, qs.map((x) => x.id));
      };
      saving.current = (saving.current ?? Promise.resolve()).then(run, run);
    },
    [isGuest, subjectId, title, adoptSession, flushUnsent],
  );
  const [showHint, setShowHint] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [finished, setFinished] = useState(restored?.finished ?? false);
  // 게스트 체험은 첫 답을 고른 순간 쿠키에 기록한다 (결과 화면까지 안 가고 다른 세트를 열어 상한을 넘기지 못하게 — 검토 N4)
  const trialMarked = useRef(!!restored && Object.values(restored.answers).some(isAnswered));
  const markTrial = useCallback(() => {
    if (!isGuest || trialMarked.current) return;
    trialMarked.current = true;
    // 서버 액션이 아니라 라우트로 쿠키를 적는다: 서버 액션에서 쿠키를 바꾸면 Next 가 화면을 다시 조립해(새 seed → 다른 세트) 방금 고른 답이 사라진다 (T-081)
    void fetch("/api/guest-trial", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ quizKey: guestQuizKey }) }).catch(() => {});
  }, [isGuest, guestQuizKey]);
  const pathname = usePathname();
  const search = useSearchParams();
  const loginHref = `/login?next=${encodeURIComponent(pathname + (search?.size ? `?${search.toString()}` : ""))}`;
  const [salt, setSalt] = useState(restored?.salt ?? seed);

  // D-026: 첫 답을 저장하기 전(주소가 아직 ?subject=… 일 때) 다시 로드돼도 같은 세트가 나오게 주소에 seed 를 붙인다.
  // 라우터 이동(서버 요청) 없이 주소만 바꾸되, state 를 null 로 넘겨 Next 라우터도 새 주소(seed 포함)를 알게 한다 — 라우터가 화면을 다시
  // 조립할 일이 생겨도 같은 seed 로 같은 세트가 온다 (T-081). 세션 주소·이미 seed 가 있는 주소는 그대로
  // 주소 키 사본으로 세션을 이어 받았으면(첫 저장과 새로고침이 겹친 경우) 첫 저장 때처럼 세션 주소로 바꾼다
  const restoredSession = fromAddress ? (restored?.sessionId ?? null) : null;
  useEffect(() => {
    if (!hydrated || initial.length === 0) return;
    try {
      const { pathname: path, search: qs, hash } = window.location;
      const sp = new URLSearchParams(qs);
      if (path !== "/quiz" || sp.has("session")) return;
      if (restoredSession) window.history.replaceState(window.history.state, "", quizSessionHref(restoredSession));
      else if (!sp.has("seed")) window.history.replaceState(null, "", `${path}${qs ? `${qs}&` : "?"}seed=${seed}${hash}`);
    } catch {
      // 주소 교체 실패는 무시
    }
  }, [hydrated, initial.length, seed, restoredSession]);

  // D-026: 풀이 중에만 당겨서 새로고침을 끈다 (결과 화면·다른 페이지는 그대로)
  const solving = hydrated && questions.length > 0 && !finished && !guestLocked;
  useEffect(() => {
    if (!solving) return;
    const root = document.documentElement;
    root.classList.add("quiz-solving");
    return () => root.classList.remove("quiz-solving");
  }, [solving]);

  // 상태가 바뀔 때마다 탭 스냅샷을 쓴다. 키가 바뀌면(세션 생김·틀린 문제 다시 풀기) 옛 키는 지운다.
  // hydration 전 첫 그림은 쓰지 않는다 (그 초기값이 남아 있던 스냅샷을 덮지 않게)
  const snapKeysRef = useRef<string[]>([]);
  useEffect(() => {
    if (!hydrated || questions.length === 0) return;
    const store = tabStore();
    if (!store) return;
    const ids = questions.map((x) => x.id);
    const keys = [snapshotKey({ sessionId, quizKey }, ids)];
    // 주소로 연 화면은 세션이 생겨도 주소 키에 사본을 둔다 — 첫 저장과 새로고침이 겹쳐도 이어 가게 (D-026)
    if (fromAddress && sessionId) keys.push(snapshotKey({ sessionId: null, quizKey }, ids));
    for (const k of snapKeysRef.current) if (!keys.includes(k)) removeSnapshot(store, k);
    snapKeysRef.current = keys;
    const snap: QuizSnapshot = { v: 1, savedAt: Date.now(), listHash: listHashOf(ids), sessionId, idx, answers, elapsed, dismissed: [...dismissed], finished, salt, struck: [...struck], ...(unsent.length > 0 ? { unsent } : {}) };
    // picks(고르는 중)는 스냅샷 모양 밖의 덧붙임 — parseSnapshot 은 무시하고 pendingPicksOf 가 따로 읽는다
    for (const k of keys) writeSnapshot(store, k, Object.assign({ picks: pending }, snap));
  }, [hydrated, fromAddress, questions, sessionId, quizKey, idx, answers, elapsed, dismissed, finished, salt, struck, pending, unsent]);

  // 보내지 못한 기록 다시 보내기: 화면이 열릴 때(새로고침 뒤 스냅샷의 줄), 온라인 복귀, 화면이 다시 보일 때
  useEffect(() => {
    if (!hydrated || isGuest) return;
    flushUnsent();
    const onVisible = () => {
      if (document.visibilityState === "visible") flushUnsent();
    };
    window.addEventListener("online", flushUnsent);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", flushUnsent);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hydrated, isGuest, flushUnsent]);

  const q = questions[idx];
  const order = useMemo(() => (q ? shuffleChoices(q, salt) : []), [q, salt]);
  const a = q ? answers[q.id] : undefined;
  const answered = isAnswered(a);
  const qid = q?.id ?? null;
  // 정답 선지(원래 ord)와 고를 개수. 정답이 2개 이상이면 그만큼 고를 때까지 토글로 고른다
  const correctSet = useMemo(() => new Set(q ? correctOrdsOf(q) : []), [q]);
  const target = q ? pickTarget(q) : 1;
  const multi = correctSet.size > 1;
  // 스냅샷에서 되살린 낡은 목록도 지금 문항의 선지·정답 수에 맞춰 쓴다
  const picking = useMemo(() => (q ? cleanPicks(pending[q.id] ?? [], q.choices.map((c) => c.ord), target) : []), [q, pending, target]);
  const capped = qid ? (elapsed[qid] ?? 0) >= TIMER_CAP : true;
  useEffect(() => {
    if (!qid || answered || finished || capped) return;
    const id = setInterval(() => setElapsed((e) => ({ ...e, [qid]: Math.min(TIMER_CAP, (e[qid] ?? 0) + 1) })), 1000);
    return () => clearInterval(id);
  }, [qid, answered, finished, capped]);
  // 답하기 전의 시간도 잃지 않게: 30초마다, 그리고 탭을 숨기거나 닫을 때 세션에 저장한다
  const latest = useRef({ questions, idx, answers, finished });
  useEffect(() => {
    latest.current = { questions, idx, answers, finished };
  }, [questions, idx, answers, finished]);
  // 주소 4/4: 로그인 사용자는 화면이 열리면 곧바로 세션을 만들고 주소를 /quiz/<세션> 으로 (서버 액션 = POST, 페이지 읽기·미리 불러오기는 쓰지 않는다).
  // 이미 세션이 있으면(이어 풀기·세션 주소·스냅샷 복원) 만들지 않는다. 답 0개 세션은 이어서 풀기 목록에 나오지 않는다(SQL 이 거른다).
  // 저장 줄(saving)에 함께 서서 첫 답 저장이 세션을 하나 더 만들지 않게 한다. 실패하면 예전처럼 첫 저장이 세션을 만든다
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // 조립 주소(/quiz?…)는 seed 를 붙이는 라우터 갱신(D-026, replaceState(null))이 그려진 뒤에 만든다. 그 갱신은 전환이라
  // 서버 액션과 같은 전환에 묶여 액션이 끝난 뒤에 그려지고, 그때 라우터가 주소를 자기 주소(seed 붙은 조립 주소)로 다시 써서 세션 주소를 덮는다
  const seedCommitted = pathname !== "/quiz" || !!search?.has("seed");
  useEffect(() => {
    if (!hydrated || !seedCommitted || isGuest || guestLocked || initial.length === 0 || sessionRef.current) return;
    const ids = initial.map((x) => x.id);
    const key = `${snapshotKey({ sessionId: null, quizKey }, ids)}:${seed}`;
    let pending = startingSessions.get(key);
    if (!pending) {
      pending = startSessionAction({ subjectId, title, questionIds: ids, position: latest.current.idx }).then(
        (r) => (r.ok ? r.data : null),
        () => null,
      );
      const mine = pending;
      void mine.finally(() => {
        if (startingSessions.get(key) === mine) startingSessions.delete(key);
      });
      startingSessions.set(key, pending);
    }
    const run = async () => {
      const id = await pending;
      // 기다리는 동안 화면을 떠났으면 주소를 바꾸지 않는다 (빈 세션은 목록에 나오지 않는다)
      if (id && mounted.current && !sessionRef.current) adoptSession(id, ids);
    };
    saving.current = (saving.current ?? Promise.resolve()).then(run, run);
  }, [hydrated, seedCommitted, isGuest, guestLocked, initial, quizKey, seed, subjectId, title, adoptSession]);
  const tick30 = !!qid && !answered && (elapsed[qid] ?? 0) > 0 && (elapsed[qid] ?? 0) % 30 === 0;
  useEffect(() => {
    if (!tick30 || isGuest) return;
    const l = latest.current;
    if (!l.finished) persist(l.questions, l.idx, l.answers, false);
  }, [tick30, isGuest, persist]);
  useEffect(() => {
    if (isGuest) return;
    const flush = () => {
      if (document.visibilityState !== "hidden") return;
      const l = latest.current;
      if (!l.finished && (Object.keys(elapsedRef.current).length > 0 || Object.keys(l.answers).length > 0)) persist(l.questions, l.idx, l.answers, false);
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [isGuest, persist]);

  const goTo = (i: number) => {
    setShowHint(false);
    setShowAll(false);
    setChatOpen(false); // 문항이 바뀌면 채팅은 접고 새 문항 맥락으로 다시 시작
    setIdx(i);
  };
  /** 문항을 넘기면 화면 맨 위부터 (이전 문항의 스크롤 위치가 남지 않게). 저장(persist) 뒤에 부른다. 첫 렌더·복원에서는 부르지 않는다 */
  const toTop = () => window.scrollTo(0, 0);
  const goPrev = () => {
    if (idx <= 0) return;
    goTo(idx - 1);
    toTop();
  };

  const select = useCallback(
    async (choice: Choice) => {
      // hydration 직후 첫 그림(서버 key)은 곧 새로 마운트되므로 거기서 고른 답은 사라진다 → 클라이언트 그림에서만 받는다 (T-054)
      if (!hydrated || !q || answered) return;
      // 정답 수(k)만큼 고르기 전에는 고름·해제만 한다. k 개가 되는 순간 채점·기록 (단일 정답은 누르면 바로)
      const step = pickChoice(picking, choice.ord, target);
      if ("pending" in step) {
        setPending((p) => ({ ...p, [q.id]: step.pending }));
        return;
      }
      const selectedOrds = step.submit;
      setPending((p) => {
        const n = { ...p };
        delete n[q.id];
        return n;
      });
      const isCorrect = gradeQuiz(q, selectedOrds);
      const prev = answers[q.id];
      const confused = prev?.confused ?? false;
      if (isGuest) {
        setAnswers({ ...answers, [q.id]: { selectedOrds, isCorrect, confused, attemptId: prev?.attemptId ?? null } });
        markTrial();
        return;
      }
      // 헷갈림을 먼저 눌러 둔 경우(prev.attemptId): 기존 기록은 두고 새 기록을 남긴다. 응답 전까지 답은 이 기록의 키를 가리킨다
      const key = newRecordKey();
      const nextAnswers = { ...answers, [q.id]: { selectedOrds, isCorrect, confused, attemptId: prev?.attemptId ?? null, recordKey: key } };
      setAnswers(nextAnswers);
      persist(questions, idx, nextAnswers, false);
      await sendAttempt({ key, questionId: q.id, selectedOrds, confused, elapsedSec: elapsed[q.id] ?? 0, tries: 0 });
    },
    [hydrated, q, answered, picking, target, answers, isGuest, persist, questions, idx, elapsed, markTrial, sendAttempt],
  );

  const toggleConfused = async () => {
    if (!q) return;
    const cur = answers[q.id];
    const next = !marksOf(q.id).confused;
    const nextAnswers = {
      ...answers,
      [q.id]: { selectedOrds: cur?.selectedOrds ?? [], isCorrect: cur?.isCorrect ?? null, confused: next, attemptId: cur?.attemptId ?? null, ...(cur?.recordKey ? { recordKey: cur.recordKey } : {}) },
    };
    setAnswers(nextAnswers);
    if (isGuest) return;
    if (next) autoUndismiss(q.id);
    persist(questions, idx, nextAnswers, false);
    const qid = q.id;
    // 답 기록이 아직 응답 전이면 그 결과를 기다린 뒤 고른다 — 같은 문항에 채점 기록이 둘 생기지 않게
    let now: { selectedOrds: number[]; attemptId: string | null; recordKey?: string } = cur ?? { selectedOrds: [], attemptId: null };
    const running = now.recordKey ? sendingRef.current.get(now.recordKey) : undefined;
    if (running) {
      const res = await running;
      now = "unsentKey" in res ? { ...now, recordKey: res.unsentKey } : { selectedOrds: now.selectedOrds, attemptId: res.attemptId ?? now.attemptId };
    }
    const plan = confusedSync(now, unsentRef.current);
    if (plan.kind === "queued") {
      // 보내지 못한 기록은 헷갈림만 바꿔 두고 다시 보낸다 (다시 보낼 때 함께 간다)
      changeUnsent((l) => setUnsentConfused(l, plan.key, next));
      flushUnsent();
      return;
    }
    if (plan.kind === "set") {
      try {
        await track(setConfusedAction(plan.attemptId, next));
      } catch {
        setSyncError(true);
      }
      return;
    }
    // 서버 기록이 없다: 고른 답이 있으면 그 선지로 채점 기록을 남긴다(헷갈림이 고른 선지를 지우지 않게), 없으면 헷갈림만
    const key = newRecordKey();
    setAnswers((s) => (s[qid] ? { ...s, [qid]: { ...s[qid], recordKey: key } } : s));
    const answeredNow = plan.selectedOrds.length > 0;
    await sendAttempt({ key, questionId: qid, selectedOrds: plan.selectedOrds, confused: next, elapsedSec: answeredNow ? (elapsedRef.current[qid] ?? 0) : null, tries: 0 });
  };

  const goNext = () => {
    if (idx + 1 >= questions.length) {
      // 덜 풀고 제출: 미응답이 남으면 끝내지 않은 퀴즈로 두고(이어서 풀기 목록) 첫 미응답 위치를 기억한다
      const first = firstUnansweredIndex(
        questions.map((x) => x.id),
        answers,
      );
      setFinished(true);
      persist(questions, first >= 0 ? first : idx, answers, first < 0);
    } else {
      goTo(idx + 1);
      persist(questions, idx + 1, answers, false);
    }
    toTop();
  };

  /** 풀이 화면: 저장함에서 빼기 / 되돌리기 (답을 고른 뒤에만) */
  const toggleDismiss = (id: string) => (dismissed.has(id) ? undoDismiss([id]) : dismissMany([id]));

  /** 단축키: 1~9 선지 고르기, ←/→ 문항 이동, q 헷갈림 · w 저장 · x 빼기 토글, Ctrl/⌘+Enter 는 마지막 문항에서 결과 보기 */
  useEffect(() => {
    if (finished || !q) return;
    const onKey = (e: KeyboardEvent) => {
      if (!hydrated) return; // 클라이언트 그림 전(key=server 인스턴스)의 입력은 새 마운트에서 사라지고 서버 기록만 남는다 (검토 사소 1)
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        if (idx + 1 >= questions.length) {
          e.preventDefault();
          goNext();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Shift+화살표는 글 선택(입력칸 밖에서도)이다 → 문항을 넘기지 않는다 (2026-12-27 버그)
      if (e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
        return;
      }
      if (e.key === "ArrowLeft") {
        if (idx > 0) {
          e.preventDefault();
          goPrev();
        }
        return;
      }
      // 글자 단축키는 자판 배치(한글 입력 상태 포함)와 상관없이 물리 키로 본다
      if (e.code === "KeyQ") {
        e.preventDefault();
        void toggleConfused();
        return;
      }
      if (e.code === "KeyW") {
        if (!isGuest) {
          e.preventDefault();
          toggleSave(q.id);
        }
        return;
      }
      if (e.code === "KeyX") {
        if (!isGuest && answered && !dismissBusy) {
          e.preventDefault();
          toggleDismiss(q.id);
        }
        return;
      }
      const at = shortcutIndex(e.key);
      if (at !== null && !answered && !e.repeat) {
        const c = order[at];
        if (!c || struck.has(`${q.id}:${c.ord}`)) return;
        e.preventDefault();
        void select(c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const retryWrong = () => {
    const wrong = questions.filter((x) => answers[x.id]?.isCorrect === false || answers[x.id]?.isCorrect === null);
    if (wrong.length === 0) return;
    setQuestions(wrong);
    setAnswers({});
    setPending({});
    goTo(0);
    setFinished(false);
    setSalt(Date.now() & 0xffff);
    // 다시 풀기는 새 세션으로 저장한다
    sessionRef.current = null;
    setSessionId(null);
    persist(wrong, 0, {}, false);
    toTop();
  };

  /** 푸는 동안만 머리 줄이 나가기 전에 묻는다(<html data-leave-guard="quiz">, access leave-guard 가 읽는다). 결과·잠김·빈 화면은 묻지 않는다 */
  useEffect(() => {
    if (!solving) return;
    const html = document.documentElement;
    html.dataset.leaveGuard = "quiz";
    return () => {
      delete html.dataset.leaveGuard;
    };
  }, [solving]);

  if (questions.length === 0) {
    return (
      <div className={guestLocked ? "mt-6" : "card mt-6 text-center"}>
        {guestLocked ? (
          // AI 질문 한도 안내(ChatPanel)와 같은 노란 안내: 오늘 체험을 다 썼다는 것은 오류가 아니라 기다리면 풀리는 한도다
          <div role="status" className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="mt-0.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            <p className="min-w-0 break-words">{t("quiz.guest_locked", { n: guestLimit ?? 5 })}</p>
          </div>
        ) : (
          <p className="text-muted">{error ?? t("quiz.empty")}</p>
        )}
        <div className={`mt-4 flex flex-wrap gap-2 ${guestLocked ? "" : "justify-center"}`}>
          {guestLocked && (
            <Link href={loginHref} className="btn-primary">
              {t("quiz.guest_trial_login")}
            </Link>
          )}
          <Link href={backHref} className="btn-secondary">
            {t("quiz.back")}
          </Link>
        </div>
      </div>
    );
  }

  /** 결과 화면 → 안 푼 문항부터 이어서 풀기 (같은 진행 상태, 주소는 이미 /quiz/<세션>) */
  const resumeUnanswered = () => {
    const first = firstUnansweredIndex(
      questions.map((x) => x.id),
      answers,
    );
    if (first < 0) return;
    setFinished(false);
    goTo(first);
    persist(questions, first, answers, false);
    toTop();
  };

  if (finished) {
    const unanswered = unansweredCount(
      questions.map((x) => x.id),
      answers,
    );
    const graded = questions.filter((x) => isAnswered(answers[x.id]));
    const correct = graded.filter((x) => answers[x.id]?.isCorrect === true);
    const wrong = questions.filter((x) => answers[x.id]?.isCorrect === false);
    const confused = questions.filter((x) => marksOf(x.id).confused);
    // 다시 볼 문항: 틀림·헷갈림·저장 중 하나라도 해당하면 한 번만 나온다 (이유는 배지로). 뺀 문항은 저장·헷갈림이 꺼진 것으로 본다
    const review = questions.filter((x) => !dismissed.has(x.id) && (answers[x.id]?.isCorrect === false || marksOf(x.id).confused || marksOf(x.id).saved));
    const totalPts = graded.reduce((s, x) => s + pts(x), 0);
    const gotPts = correct.reduce((s, x) => s + pts(x), 0);
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
    // 총 소요 시간: 문항마다 상한(10분)으로 자른 값을 더한다
    const totalSec = questions.reduce((s, x) => s + Math.min(TIMER_CAP, elapsed[x.id] ?? 0), 0);
    return (
      <section className="flex flex-col gap-4 pb-20">
        {/* 결과 화면에서도 아직 끝나지 않은 답 기록이 10초를 넘으면 알린다 */}
        <SlowToast show={slow} />
        <div className="card text-center">
          {!isGuest && unanswered > 0 && (
            <div className="mb-3 flex justify-center">
              <button type="button" className="btn-primary" onClick={resumeUnanswered}>
                {t("quiz.resume_unanswered", { n: unanswered })}
              </button>
            </div>
          )}
          <div className="text-sm text-muted">{title}</div>
          <div className="mt-1 text-4xl font-bold">{t("quiz.score_pts", { got: fmt(gotPts), total: fmt(totalPts) })}</div>
          <div className="mt-1 text-muted">
            {t("quiz.score_count", { correct: correct.length, total: graded.length, pct: totalPts ? Math.round((gotPts / totalPts) * 100) : 0 })}
          </div>
          {timerOn && totalSec > 0 && <div className="mt-1 font-mono text-sm tabular-nums text-muted">⏱ {t("quiz.total_time", { t: formatTotal(totalSec) })}</div>}
          {isGuest && (
            <div className="mt-4 rounded-lg border border-warn/40 bg-warn/5 p-4 text-left">
              <p className="font-semibold">{t("quiz.guest_trial_title", { n: questions.length })}</p>
              <p className="mt-1 text-sm text-muted">{t("quiz.guest_trial_body")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={loginHref} className="btn-primary">
                  {t("quiz.guest_trial_login")}
                </Link>
                <Link href="/signup" className="btn-secondary">
                  {t("quiz.guest_trial_signup")}
                </Link>
              </div>
            </div>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {wrong.length > 0 && (
              <button className="btn-primary" onClick={retryWrong}>
                {t("quiz.retry_wrong", { n: wrong.length })}
              </button>
            )}
            <Link href={backHref} className="btn-secondary">
              {t("quiz.home")}
            </Link>
          </div>
        </div>
        <ReviewList
          items={review}
          counts={{
            all: review.length,
            wrong: wrong.filter((x) => !dismissed.has(x.id)).length,
            confused: confused.filter((x) => !dismissed.has(x.id)).length,
            saved: review.filter((x) => marksOf(x.id).saved).length,
          }}
          filter={reviewFilter}
          onFilter={setReviewFilter}
          answers={answers}
          subjectId={subjectId}
          isGuest={isGuest}
          marksOf={marksOf}
          numbers={questionNumbers}
          onToggleSave={toggleSave}
          onAsk={askAbout}
          elapsed={timerOn ? elapsed : null}
          onDismiss={dismissMany}
          dismissedCount={dismissed.size}
          onUndoDismiss={() => undoDismiss()}
          busy={dismissBusy}
          VariantButton={VariantButton}
        />
        {!isGuest && subjectId && chatTarget && (
          <ChatDock key={chatTarget.id} subjectId={subjectId} subjectName={title} question={toChatQuestion(chatTarget)} revealed open={chatOpen} onOpenChange={setChatOpen} />
        )}
      </section>
    );
  }


  const jump = (i: number) => {
    goTo(i);
    persist(questions, i, answers, false);
    toTop();
  };
  const navGrid = (
    <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 lg:grid-cols-5">
      {questions.map((x, i) => {
        const an = answers[x.id];
        const done = isAnswered(an);
        const cls = !done
          ? "bg-card border-border"
          : an?.isCorrect
            ? "bg-ok-soft border-ok/40 text-ok"
            : an?.isCorrect === false
              ? "bg-bad-soft border-bad/40 text-bad"
              : "bg-warn-soft border-warn/40 text-warn";
        return (
          <button
            key={x.id}
            onClick={() => jump(i)}
            aria-current={i === idx ? "step" : undefined}
            className={`h-9 rounded-lg border text-sm font-semibold tabular-nums ${cls} ${i === idx ? "ring-2 ring-accent" : ""}`}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );

  // 전체 누적: 문항마다 상한으로 자른 값의 합
  const runningTotal = Object.values(elapsed).reduce((s, v) => s + Math.min(TIMER_CAP, v), 0);
  const timerChip = timerOn ? (
    <button
      type="button"
      onClick={toggleTimer}
      title={t("quiz.timer_hide")}
      className={`min-w-0 max-w-full truncate rounded-md px-1 py-0.5 font-mono text-[11px] tabular-nums sm:px-1.5 sm:text-xs ${answered ? "text-muted" : "bg-card text-foreground"}`}
    >
      ⏱ {formatElapsed(elapsed[q.id] ?? 0, t("quiz.timer_cap"))}
      <span className="ml-1 text-muted sm:ml-1.5">
        · {t("quiz.timer_total")} {formatTotal(runningTotal)}
      </span>
    </button>
  ) : (
    <button type="button" onClick={toggleTimer} title={t("quiz.timer_show")} className="rounded-md px-1.5 py-0.5 text-xs text-muted opacity-50 hover:opacity-100">
      ⏱
    </button>
  );
  const unitTitle = q.unit_id ? unitLabels[q.unit_id] : null;

  return (
    <div className="flex flex-col gap-3 pb-20 lg:flex-row lg:items-start">
    <section className="flex min-w-0 flex-1 flex-col gap-3">
      {/* 머리: 큰 ← / → 를 문제 카드 위에 둔다 (폰에서 엄지로 넘기기 쉽게, 아래 이전·다음과 같은 높이) */}
      <div className="flex items-center gap-2 text-sm text-muted">
        <button
          type="button"
          className="btn-secondary min-h-11 min-w-24 shrink-0 grow basis-0 px-3 text-lg leading-6 disabled:opacity-30"
          disabled={idx === 0}
          aria-label={t("common.prev")}
          title={t("common.prev")}
          onClick={goPrev}
        >
          ←
        </button>
        {/* 버튼은 폭 하한(min-w-24, 마지막 문항의 결과 보기는 min-w-28 + px-2 = 영어 "See results" 도 들어가는 폭)을 지키고, 좁으면 가운데 정보가 줄어든다(min-w-0 + truncate, 타이머는 뒤의 "· 전체" 부터 잘린다).
            폰에서는 번호 위·타이머 아래로 쌓아 버튼 폭을 넓힌다 */}
        <span className="flex min-w-0 shrink flex-col items-center overflow-hidden sm:flex-row sm:gap-2">
          {/* 문항 번호(questionNumbers)는 머리에 두지 않는다 — 번호판·저장함에서만 보인다 (캡틴 결정 2026-12-05) */}
          <span className="min-w-0 max-w-full truncate tabular-nums">
            {idx + 1} / {questions.length}
          </span>
          {timerChip}
        </span>
        <button
          type="button"
          className={`${answered ? "btn-primary" : "btn-secondary"} min-h-11 shrink-0 grow basis-0 ${idx + 1 >= questions.length ? "min-w-28 px-2" : "min-w-24 px-3 text-lg leading-6"}`}
          aria-label={idx + 1 >= questions.length ? t("quiz.results") : answered ? t("common.next") : t("quiz.skip")}
          title={idx + 1 >= questions.length ? t("quiz.results") : answered ? t("common.next") : t("quiz.skip")}
          onClick={goNext}
        >
          {idx + 1 >= questions.length ? t("quiz.results") : "→"}
        </button>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
        <div className="h-full bg-accent transition-all" style={{ width: `${((idx + (answered ? 1 : 0)) / questions.length) * 100}%` }} />
      </div>
      {syncError && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">
          <span className="flex-1">{t("quiz.sync_error")}</span>
          <button type="button" className="btn-secondary btn-sm" onClick={() => window.location.reload()}>
            {t("quiz.sync_reload")}
          </button>
        </div>
      )}

      {(
        <div className="card">
          {unitTitle && <div className="mb-1 truncate text-xs text-muted">{unitTitle}</div>}
          <QuestionBadges q={{ ...q, topic: answered ? q.topic : null }} showTraps={false} />
          {multi && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="badge bg-accent-soft font-semibold text-accent">{t("quiz.multi_count", { n: target })}</span>
              {!answered && <span className="tabular-nums text-muted">{t("quiz.multi_hint", { picked: picking.length, n: target })}</span>}
            </p>
          )}
          <Markdown text={q.prompt} format={formatOf(q)} className="mt-1 text-xl font-semibold leading-relaxed" />
          {correctSet.size === 0 && <p className="mt-2 text-sm text-warn">{t("quiz.no_answer_warn")}</p>}
          {correctSet.size > 0 && q.needs_review && <p className="mt-2 text-sm text-warn">{t("quiz.needs_review_warn")}</p>}
          <ul className="mt-4 flex flex-col gap-2">
            {order.map((c, i) => {
              const picked = !!a?.selectedOrds.includes(c.ord);
              const isAns = correctSet.has(c.ord);
              // 지운 선지는 모드를 꺼도 지워진 채로 둔다 (× 칸만 사라진다). 되살리려면 모드를 켜고 × 를 다시 누른다
              const out = !answered && struck.has(`${q.id}:${c.ord}`);
              const held = !answered && picking.includes(c.ord); // 복수 정답: 고르는 중
              // 복수 정답은 채점 뒤 정답 선지(고른 것·놓친 것 모두)에 "✓ 정답", 고른 오답에 "✗ 오답" 글도 붙인다 (단일 정답은 지금처럼 색만)
              const mark = answered && multi ? choiceMark(isAns, picked) : "rest";
              let cls = "border-border bg-card";
              if (answered) {
                if (isAns) cls = "border-ok bg-ok-soft";
                else if (picked) cls = "border-bad bg-bad-soft";
                else cls = "border-border opacity-70";
              } else if (out) cls = "border-border bg-background text-muted line-through opacity-60";
              else if (held) cls = "border-accent bg-accent-soft";
              return (
                <li key={c.ord} className="flex items-stretch gap-1.5">
                  {/* 지우기(소거) 칸: 선지 버튼과 겹치지 않게 왼쪽에 따로 둔다. 모바일에서도 항상 보인다 */}
                  {!answered && strikeOn && (
                    <button
                      type="button"
                      aria-label={out ? t("quiz.strike_undo") : t("quiz.strike")}
                      aria-pressed={out}
                      title={out ? t("quiz.strike_undo") : t("quiz.strike")}
                      onClick={() => toggleStrike(q.id, c.ord)}
                      className={`flex w-10 shrink-0 items-center justify-center rounded-xl border text-xl leading-none transition ${
                        out ? "border-bad bg-bad-soft font-bold text-bad" : "border-border text-muted opacity-40 hover:opacity-100 active:scale-95"
                      }`}
                    >
                      ×
                    </button>
                  )}
                  <button
                    onClick={() => select(c)}
                    // 클라이언트 그림이 뜨기 전에는 누를 수 없다 (그 사이 고른 답은 새로 마운트되며 사라진다, T-054)
                    disabled={!hydrated || answered || out}
                    aria-pressed={multi && !answered ? held : undefined}
                    className={`min-w-0 flex-1 rounded-xl border-2 px-4 py-3 text-left text-lg transition ${cls} ${!answered && !out ? "active:scale-[0.99] hover:border-accent" : ""}`}
                  >
                    <span className="mr-2 font-bold text-muted">{i + 1}</span>
                    <Markdown text={c.text} format={formatOf(q)} inline />
                    {mark !== "rest" && (
                      <span className={`ml-2 inline-block text-sm font-semibold ${mark === "wrong" ? "text-bad" : "text-ok"}`}>
                        {t(mark === "correct" ? "quiz.mark_correct" : "quiz.mark_wrong")}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {answered && (
            <div className="mt-3 flex flex-col gap-2">
              <div className={`text-lg font-bold ${a?.isCorrect ? "text-ok" : a?.isCorrect === false ? "text-bad" : "text-warn"}`}>
                {a?.isCorrect ? t("quiz.correct") : a?.isCorrect === false ? t("quiz.wrong") : t("quiz.ungraded")}
              </div>
              {q.explanation && (
                <div className="rounded-xl bg-background p-3">
                  <div className="mb-1 text-xs font-semibold text-muted">{t("common.explanation")}</div>
                  <Markdown text={q.explanation} format={formatOf(q)} className="text-base" />
                </div>
              )}
              {q.choices.some((c) => c.explanation) && (
                <div className="rounded-xl bg-background p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">{t("quiz.choice_explanations")}</span>
                    <button className="text-xs text-accent" onClick={() => setShowAll(!showAll)}>
                      {showAll ? t("common.close") : t("common.expand")}
                    </button>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {order.map((c, i) => {
                      const isAns = correctSet.has(c.ord);
                      const picked = !!a?.selectedOrds.includes(c.ord);
                      if (!showAll && !isAns && !picked) return null;
                      const ex = cleanExplanation(c.explanation);
                      if (!ex) return null;
                      return (
                        <li key={c.ord} className={`text-base ${isAns ? "text-ok" : picked ? "text-bad" : "text-muted"}`}>
                          <span className="mr-1 font-bold">{i + 1}</span>
                          <Markdown text={ex} format={formatOf(q)} inline />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <SourceQuote q={q} />
              {q.trap_types.length > 0 && <QuestionBadges q={{ ...q, difficulty: null, topic: null, points: null }} />}
              {!isGuest && <EvidencePanel questionId={q.id} subjectId={subjectId} isAdmin={isAdmin} showChat={false} />}
              {!isGuest && (
                <div className="flex flex-wrap items-start gap-2">
                  {/* 메모는 카드 너비를 다 쓰게 (메모 화면처럼 넓게) */}
                  <div className="min-w-0 flex-1 basis-[min(100%,26rem)]">
                    <NoteBox key={q.id} questionId={q.id} initial={notes[q.id] ?? ""} compact importText={explanationText(q)} />
                  </div>
                  <ReportButton questionId={q.id} />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {q.hint && (
          <button className="btn-secondary btn-sm" onClick={() => setShowHint(!showHint)}>
            {showHint ? t("quiz.hint_hide") : t("quiz.hint_show")}
          </button>
        )}
        <button
          className={`btn-sm rounded-xl border px-3 py-2 font-semibold ${marksOf(q.id).confused ? "border-warn bg-warn-soft text-warn" : "border-border"}`}
          aria-keyshortcuts="Q"
          onClick={toggleConfused}
        >
          {marksOf(q.id).confused ? t("quiz.confused_on") : t("quiz.confused")}
        </button>
        {!isGuest && (
          <button
            className={`btn-sm rounded-xl border px-3 py-2 font-semibold ${marksOf(q.id).saved ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
            aria-keyshortcuts="W"
            onClick={() => toggleSave(q.id)}
          >
            {marksOf(q.id).saved ? t("quiz.saved") : t("quiz.save")}
          </button>
        )}
        {!isGuest && answered && (
          <button
            type="button"
            aria-pressed={dismissed.has(q.id)}
            title={t("quiz.dismiss_title")}
            disabled={dismissBusy}
            className={`btn-sm rounded-xl border px-3 py-2 font-semibold disabled:opacity-60 ${dismissed.has(q.id) ? "border-border bg-background text-muted" : "border-border"}`}
            aria-keyshortcuts="X"
            onClick={() => toggleDismiss(q.id)}
          >
            {dismissed.has(q.id) ? t("quiz.dismissed_on") : t("quiz.dismiss")}
          </button>
        )}
        <button
          type="button"
          aria-pressed={strikeOn}
          title={t("quiz.strike_mode_title")}
          className={`btn-sm rounded-xl border px-3 py-2 font-semibold ${strikeOn ? "border-bad bg-bad-soft text-bad" : "border-border"}`}
          onClick={toggleStrikeMode}
        >
          {strikeOn ? t("quiz.strike_mode_on") : t("quiz.strike_mode")}
        </button>
        <div className="ml-auto flex gap-2">
          {idx > 0 && (
            <button className="btn-secondary btn-sm" onClick={goPrev}>
              {t("common.prev")}
            </button>
          )}
          <button className={answered ? "btn-primary" : "btn-secondary"} onClick={goNext}>
            {idx + 1 >= questions.length ? t("quiz.results") : answered ? t("common.next") : t("quiz.skip")}
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Link href={backHref} className="btn-ghost btn-sm shrink-0 px-2 sm:px-3">
          {t("quiz.exit")}
        </Link>
        <p className="hidden text-right text-xs text-muted sm:block">{t("quiz.shortcuts_ten")}</p>
      </div>
      {showHint && q.hint && <Markdown text={q.hint} format={formatOf(q)} className="card text-base" />}
      <div className="card lg:hidden">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>{t("quiz.nav")}</span>
          <span className="tabular-nums">
            {Object.values(answers).filter(isAnswered).length}/{questions.length}
          </span>
        </div>
        {navGrid}
      </div>
    </section>
    <aside className="sticky top-20 hidden w-56 shrink-0 lg:block">
      <div className="card">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>{t("quiz.nav")}</span>
          <span className="tabular-nums">
            {Object.values(answers).filter(isAnswered).length}/{questions.length}
          </span>
        </div>
        {navGrid}
      </div>
    </aside>
    {!isGuest && subjectId && <ChatDock key={q.id} subjectId={subjectId} subjectName={title} question={toChatQuestion(q)} revealed={answered} open={chatOpen} onOpenChange={setChatOpen} displayOrder={order.map((c) => c.ord)} />}
    <SlowToast show={slow} />
    </div>
  );
}

type ReviewFilter = "all" | "wrong" | "confused" | "saved";

/** 선지 글 여러 개를 " · " 로 잇는다 (복수 정답의 정답·내 답). correct 를 주면 정답 선지는 초록, 나머지는 빨강 (내 답 줄) */
function ChoiceTexts({ items, format, correct }: { items: Choice[]; format: ReturnType<typeof formatOf>; correct?: readonly number[] }) {
  return items.map((c, i) => (
    <span key={c.ord}>
      {i > 0 && " · "}
      <span className={correct ? (correct.includes(c.ord) ? "text-ok" : "text-bad") : undefined}>
        <Markdown text={c.text} format={format} inline />
      </span>
    </span>
  ));
}

/** 결과 화면: 틀림·헷갈림·저장 문항을 한 목록으로. 이유는 배지, 칩으로 거른다 */
function ReviewList({
  items,
  counts,
  filter,
  onFilter,
  answers,
  subjectId,
  isGuest,
  marksOf,
  numbers,
  onToggleSave,
  onAsk,
  elapsed,
  onDismiss,
  dismissedCount,
  onUndoDismiss,
  busy,
  VariantButton,
}: {
  items: QuestionWithChoices[];
  counts: Record<ReviewFilter, number>;
  filter: ReviewFilter;
  onFilter: (f: ReviewFilter) => void;
  answers: Record<string, Answer>;
  subjectId: string | null;
  isGuest: boolean;
  /** 화면에 보이는 저장·헷갈림 (빼기가 덮는다) */
  marksOf: (id: string) => { saved: boolean; confused: boolean };
  /** question_id → 원래 문항 번호 */
  numbers: Record<string, string>;
  onToggleSave: (id: string) => void;
  onAsk: (q: QuestionWithChoices) => void;
  /** 문항별 소요 시간(초). 스톱워치를 숨겼으면 null */
  elapsed: Record<string, number> | null;
  /** 저장함에서 빼기 (한 개 또는 여러 개) */
  onDismiss: (ids: string[]) => void;
  dismissedCount: number;
  onUndoDismiss: () => void;
  busy: boolean;
  VariantButton?: VariantSlot;
}) {
  const t = useT();
  // 여러 개 고르기 → 한 번에 빼기
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const undoLine = dismissedCount > 0 && (
    <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
      {t("quiz.dismissed_n", { n: dismissedCount })}
      <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={onUndoDismiss}>
        {t("quiz.undo")}
      </button>
    </p>
  );
  if (items.length === 0) return undoLine ? <div className="card">{undoLine}</div> : null;
  const shown = items.filter((q) => {
    if (filter === "wrong") return answers[q.id]?.isCorrect === false;
    if (filter === "confused") return marksOf(q.id).confused;
    if (filter === "saved") return marksOf(q.id).saved;
    return true;
  });
  const shownIds = shown.map((q) => q.id);
  const pickedVisible = shownIds.filter((id) => sel.has(id));
  const togglePick = (qid: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(qid)) n.delete(qid);
      else n.add(qid);
      return n;
    });
  const removePicked = () => {
    if (pickedVisible.length === 0) return;
    onDismiss(pickedVisible);
    setSel(new Set());
    setSelecting(false);
  };
  const chips: [ReviewFilter, string, string][] = [
    ["all", t("quiz.review_all"), "border-accent bg-accent-soft text-accent"],
    ["wrong", t("quiz.wrong_list"), "border-bad bg-bad-soft text-bad"],
    ["confused", t("quiz.confused_list"), "border-warn bg-warn-soft text-warn"],
    ["saved", t("quiz.saved_list"), "border-accent bg-accent-soft text-accent"],
  ];
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">
          {t("quiz.review_list")} <span className="tabular-nums">({items.length})</span>
        </h2>
        {!isGuest && (
          <div className="flex flex-wrap items-center gap-2">
            {selecting ? (
              <>
                <button type="button" className="btn-secondary btn-sm" onClick={() => setSel(pickedVisible.length === shownIds.length ? new Set() : new Set(shownIds))}>
                  {pickedVisible.length === shownIds.length ? t("saved.pick_none") : t("saved.pick_all")}
                </button>
                {VariantButton && subjectId && <VariantButton subjectId={subjectId} questionIds={pickedVisible} />}
                <button
                  type="button"
                  className="btn-sm rounded-xl bg-bad px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                  disabled={busy || pickedVisible.length === 0}
                  onClick={removePicked}
                >
                  {busy ? t("saved.removing") : t("saved.remove_picked", { n: pickedVisible.length })}
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    setSelecting(false);
                    setSel(new Set());
                  }}
                >
                  {t("common.cancel")}
                </button>
              </>
            ) : (
              <>
                {shown.length > 0 && (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => setSelecting(true)}>
                    {t("saved.pick_mode")}
                  </button>
                )}
                {/* D-052: 묶음은 학습자에게 노출하지 않는다 (만든 묶음을 열 입구가 없음). 컴포넌트·데이터는 남겨 둔다 */}
              </>
            )}
          </div>
        )}
      </div>
      {undoLine}
      <div className="mt-2 flex flex-wrap gap-2">
        {chips.map(([k, label, active]) => (
          <button
            key={k}
            type="button"
            onClick={() => onFilter(k)}
            disabled={counts[k] === 0}
            className={`rounded-full border px-3 py-1 text-sm disabled:opacity-40 ${filter === k ? active : "border-border"}`}
          >
            {label} {counts[k]}
          </button>
        ))}
      </div>
      {shown.length === 0 && <p className="mt-3 text-sm text-muted">{t("quiz.review_empty")}</p>}
      <ol className="mt-3 flex flex-col gap-3">
        {shown.map((q, i) => {
          const ans = answers[q.id];
          // 정답·내 답은 선지 여러 개일 수 있다 (복수 정답). 원래 ord 순
          const correctOrds = correctOrdsOf(q);
          const correct = q.choices.filter((c) => correctOrds.includes(c.ord));
          const picked = q.choices.filter((c) => !!ans?.selectedOrds.includes(c.ord));
          return (
            <li key={q.id} className={`border-t border-border pt-3 first:border-t-0 first:pt-0 ${selecting ? "flex gap-2" : ""}`}>
              {selecting && (
                <label className="flex shrink-0 cursor-pointer items-start pt-0.5">
                  <input type="checkbox" className="h-5 w-5 accent-accent" checked={sel.has(q.id)} onChange={() => togglePick(q.id)} aria-label={t("saved.pick_one")} />
                </label>
              )}
              <div className="min-w-0 flex-1">
              <div className="flex gap-1 font-semibold">
                <span className="shrink-0 tabular-nums">{numbers[q.id] ?? i + 1}.</span>
                <Markdown text={q.prompt} format={formatOf(q)} className="min-w-0 flex-1" />
              </div>
              <p className="mt-1 flex flex-wrap gap-1 text-xs">
                {ans?.isCorrect === false && <span className="badge bg-bad-soft text-bad">{t("quiz.wrong")}</span>}
                {ans?.isCorrect === true && <span className="badge bg-ok-soft text-ok">{t("quiz.review_correct")}</span>}
                {marksOf(q.id).confused && <span className="badge bg-warn-soft text-warn">{t("saved.f_confused")}</span>}
                {marksOf(q.id).saved && <span className="badge bg-accent-soft text-accent">{t("saved.f_saved")}</span>}
                {elapsed && (elapsed[q.id] ?? 0) > 0 && (
                  <span className="badge bg-background font-mono tabular-nums text-muted">⏱ {formatElapsed(elapsed[q.id] ?? 0, t("quiz.timer_cap"))}</span>
                )}
              </p>
              {picked.length > 0 && ans?.isCorrect === false && (
                <div className="mt-1 text-sm">
                  {t("quiz.my_answer")}: <ChoiceTexts items={picked} format={formatOf(q)} correct={correctOrds} />
                </div>
              )}
              {correct.length > 0 && (
                <div className="mt-1 text-sm text-ok">
                  {t("common.answer")}: <ChoiceTexts items={correct} format={formatOf(q)} />
                </div>
              )}
              {correct.map((c) => c.explanation && <Markdown key={c.ord} text={cleanExplanation(c.explanation)} format={formatOf(q)} className="mt-1 text-sm text-muted" />)}
              {q.explanation && <Markdown text={q.explanation} format={formatOf(q)} className="mt-1 text-sm text-muted" />}
              <SourceQuote q={q} className="mt-1" />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <QuestionBadges q={q} />
                {!isGuest && (
                  <span className="ml-auto flex items-center gap-1">
                    <button
                      className={`btn-sm rounded-xl border px-3 py-1.5 text-sm font-semibold ${marksOf(q.id).saved ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                      onClick={() => onToggleSave(q.id)}
                    >
                      {marksOf(q.id).saved ? t("quiz.saved") : t("quiz.save")}
                    </button>
                    {subjectId && (
                      <button type="button" className="btn-ghost btn-sm" onClick={() => onAsk(q)}>
                        {t("chat.fab")}
                      </button>
                    )}
                    {!selecting && (
                      <button type="button" className="btn-ghost btn-sm text-muted" title={t("quiz.dismiss_title")} disabled={busy} onClick={() => onDismiss([q.id])}>
                        {t("common.remove")}
                      </button>
                    )}
                  </span>
                )}
              </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
