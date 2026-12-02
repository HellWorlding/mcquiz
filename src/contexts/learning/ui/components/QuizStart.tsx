"use client";
import Link from "next/link";
import { ExamEntryButton } from "./ExamEntryButton";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { subtreeIds, type TreeNode } from "@/shared/tree";
import type { Collection, QuestionSet, Subject, Unit } from "@/contexts/catalog";
import { createCollectionAction, deleteCollectionAction, deleteSessionAction } from "../actions";
import type { UnfinishedSession, UnitAttemptCounts as UnitRounds, UnitProgressRow, UnitRoundScores } from "../../domain/types";
import { DIFFICULTIES, difficultyLabel, isKoreanTitle, rangeLabel, unitLabel } from "@/shared/labels";
import { useLang, useT } from "@/shared/i18n/client";

type UnitProgress = UnitProgressRow[];

type Props = {
  subject: Subject;
  units: TreeNode<Unit>[];
  sets: QuestionSet[];
  collections: TreeNode<Collection>[];
  unitCounts: Record<string, number>;
  unitRounds: UnitRounds;
  unitProgress: UnitProgress;
  unitRoundScores: UnitRoundScores;
  collectionCounts: Record<string, number>;
  user: { id: string; isAdmin: boolean } | null;
  sessions: UnfinishedSession[];
};

type Tab = "units" | "collections" | "sets";
const COUNTS = ["10", "20", "40", "all"] as const;

export function QuizStart({ subject, units, sets, collections, unitCounts, unitRounds, unitProgress, unitRoundScores, collectionCounts, user, sessions }: Props) {
  const router = useRouter();
  const t = useT();
  const lang = useLang();
  const [sessionPending, startSessionTransition] = useTransition();
  // 모의고사 전용 과목: 탭 없이 회차(세트)만, 각 회차는 모의고사 입구만 (일반 퀴즈는 서버가 거부)
  const examOnly = subject.examOnly;
  const [tabState, setTab] = useState<Tab>(units.length ? "units" : sets.length ? "sets" : "collections");
  const tab: Tab = examOnly ? "sets" : tabState;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [count, setCount] = useState<(typeof COUNTS)[number]>("all");
  const [order, setOrder] = useState<"seq" | "random">("seq");
  const [offset, setOffset] = useState(0);
  const [difficulty, setDifficulty] = useState<string>("");
  const [under, setUnder] = useState<string>(""); // 풀이 횟수 N회 미만만
  // 처음에는 첫 대단원만 펼친다 (스크롤 줄이기)
  const [expanded, setExpanded] = useState<Set<string>>(new Set(units.length ? [units[0].id] : []));

  // 단원별 누적 문항 수 (하위 포함)
  const unitTotal = useMemo(() => {
    const m = new Map<string, number>();
    const walk = (n: TreeNode<Unit>): number => {
      const t = (unitCounts[n.id] ?? 0) + n.children.reduce((s, c) => s + walk(c), 0);
      m.set(n.id, t);
      return t;
    };
    units.forEach(walk);
    return m;
  }, [units, unitCounts]);

  // 단원별(하위 포함) 회독 상태.
  // k회독 = 단원의 모든 문항을 k번 이상 풀었다. 다음 바퀴 p/N 은 "단원 전체를 담은, 끝내지 않은 세션"의 진행만 센다.
  // (틀린 것만 다시 풀기 같은 부분 풀이는 회독 진행으로 치지 않는다 → "3회독 중 1/20" 이 남는 현상 방지)
  const unitRound = useMemo(() => {
    const m = new Map<string, RoundInfo>();
    type Cell = { n: number; correct: number };
    type Acc = { hist: Record<number, Cell>; scores: Record<number, Cell>; bySession: Map<string, { covered: number; answered: number }> };
    const addCells = (into: Record<number, Cell>, from: Record<number, Cell>) => {
      for (const [k, v] of Object.entries(from)) {
        const cur = into[+k] ?? { n: 0, correct: 0 };
        into[+k] = { n: cur.n + v.n, correct: cur.correct + v.correct };
      }
    };
    const walk = (n: TreeNode<Unit>): Acc => {
      const hist: Record<number, Cell> = {};
      addCells(hist, unitRounds[n.id] ?? {});
      const scores: Record<number, Cell> = {};
      addCells(scores, unitRoundScores[n.id] ?? {});
      const bySession = new Map<string, { covered: number; answered: number }>();
      for (const p of unitProgress) {
        if (p.unitId !== n.id) continue;
        const cur = bySession.get(p.sessionId) ?? { covered: 0, answered: 0 };
        bySession.set(p.sessionId, { covered: cur.covered + p.covered, answered: cur.answered + p.answered });
      }
      for (const c of n.children) {
        const sub = walk(c);
        addCells(hist, sub.hist);
        addCells(scores, sub.scores);
        for (const [sid, v] of sub.bySession) {
          const cur = bySession.get(sid) ?? { covered: 0, answered: 0 };
          bySession.set(sid, { covered: cur.covered + v.covered, answered: cur.answered + v.answered });
        }
      }
      const keys = Object.keys(hist).map(Number).filter((k) => hist[k].n > 0);
      if (keys.length) {
        const total = keys.reduce((s, k) => s + hist[k].n, 0);
        const rounds = Math.min(...keys);
        let progressed = 0;
        // 단원 일부만 담은 세션(10문항만 골라 풀기 등)의 진행도: 회독으로 치지는 않지만 "일부 3/10" 으로 보여 준다
        let partial: RoundInfo["partial"] = null;
        for (const v of bySession.values()) {
          if (v.covered >= total) {
            if (v.answered > progressed) progressed = v.answered;
          } else if (v.answered > 0 && (!partial || v.answered > partial.answered)) partial = { answered: v.answered, covered: v.covered };
        }
        // 완료된 회독 1..rounds 각각의 정답 수 (i번째 풀이 기준)
        const perRound = Array.from({ length: rounds }, (_, i) => ({ round: i + 1, correct: scores[i + 1]?.correct ?? 0, n: total }));
        m.set(n.id, { rounds, progressed: Math.min(progressed, total), total, perRound, partial });
      }
      return { hist, scores, bySession };
    };
    units.forEach(walk);
    return m;
  }, [units, unitRounds, unitProgress, unitRoundScores]);

  const allUnits = useMemo(() => {
    const out: TreeNode<Unit>[] = [];
    const walk = (n: TreeNode<Unit>[]) => {
      for (const x of n) {
        out.push(x);
        walk(x.children);
      }
    };
    walk(units);
    return out;
  }, [units]);

  // 선택된 단원(하위 포함)의 총 문항 수. 상위를 골랐으면 하위는 따로 세지 않는다.
  const selectedTotal = useMemo(() => {
    const picked = allUnits.filter((u) => selected.has(u.id));
    const covered = new Set<string>();
    let total = 0;
    for (const u of picked) {
      if (covered.has(u.id)) continue;
      for (const id of subtreeIds(u)) covered.add(id);
      total += unitTotal.get(u.id) ?? 0;
    }
    return total;
  }, [allUnits, selected, unitTotal]);

  // "N번부터 M번까지" 직접 입력 (비우면 위의 문항 수·구간 설정을 따른다)
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const customRange = (() => {
    const f = Number(rangeFrom);
    const t = Number(rangeTo);
    if (!rangeFrom && !rangeTo) return null;
    if (!Number.isInteger(f) || f < 1) return null;
    const to = rangeTo ? t : selectedTotal;
    if (!Number.isInteger(to) || to < f) return null;
    return { from: f, to: Math.min(to, selectedTotal) };
  })();

  const toggleUnit = (node: TreeNode<Unit>) => {
    const ids = subtreeIds(node);
    setSelected((prev) => {
      const next = new Set(prev);
      const on = !next.has(node.id);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setOffset(0);
  };

  const start = () => {
    const p = new URLSearchParams({ subject: subject.id, count, order });
    if (order === "seq" && count !== "all") p.set("offset", String(offset));
    if (customRange) {
      // 번호 구간이 우선: 순서대로, from-1 부터 (to-from+1) 개
      p.set("order", "seq");
      p.set("offset", String(customRange.from - 1));
      p.set("count", String(customRange.to - customRange.from + 1));
    }
    if (difficulty) p.set("difficulty", difficulty);
    if (under && Number(under) > 0) p.set("under", under);
    // 상위가 선택된 하위는 빼고 보낸다 (서버가 하위를 다시 펼친다)
    const roots = allUnits.filter((u) => selected.has(u.id) && !(u.parentId && selected.has(u.parentId)));
    if (roots.length) p.set("units", roots.map((u) => u.id).join(","));
    router.push(`/quiz?${p.toString()}`);
  };

  const chunks = useMemo(() => {
    if (count === "all" || order !== "seq" || selectedTotal === 0) return [];
    const n = Number(count);
    const out: { offset: number; label: string }[] = [];
    for (let o = 0; o < selectedTotal; o += n) out.push({ offset: o, label: rangeLabel(o + 1, Math.min(o + n, selectedTotal), isKoreanTitle(subject.name)) });
    return out;
  }, [count, order, selectedTotal, subject.name]);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subject.name}</h1>
        <div className="flex shrink-0 gap-1">
          <Link href={`/chat?subject=${subject.id}`} target="_blank" rel="noopener" className="btn-ghost btn-sm">
            {t("start.ask_ai")}
          </Link>
          <Link href={`/saved?subject=${subject.id}`} className="btn-ghost btn-sm">
            {t("start.saved_link")}
          </Link>
        </div>
      </div>

      {!examOnly && sessions.length > 0 && (
        <div className="card flex flex-col gap-2">
          <div className="font-semibold">{t("start.resume")}</div>
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center gap-2 text-sm">
              <Link href={`/quiz?session=${s.id}`} className="btn-primary btn-sm">
                {s.title} · {Math.min(s.position + 1, s.total)}/{s.total}
              </Link>
              <span className="text-muted">{new Date(s.updatedAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              <button
                className="btn-ghost btn-sm ml-auto text-bad"
                disabled={sessionPending}
                onClick={() =>
                  startSessionTransition(async () => {
                    await deleteSessionAction(s.id);
                    router.refresh();
                  })
                }
              >
                {t("start.discard")}
              </button>
            </div>
          ))}
        </div>
      )}

      {!examOnly && (
        <div className="flex gap-1 rounded-xl bg-card p-1">
          {(
            [
              ["units", t("start.tab_units")],
              ["collections", t("start.tab_collections")],
              ["sets", t("start.tab_sets")],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold ${tab === k ? "bg-accent text-white" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {tab === "units" && (
        <div className="card">
          {units.length === 0 ? (
            <p className="text-muted">{t("start.no_units")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {units.map((u) => (
                <UnitRow
                  key={u.id}
                  node={u}
                  selected={selected}
                  expanded={expanded}
                  total={unitTotal}
                  round={unitRound}
                  onToggle={toggleUnit}
                  onExpand={(id) =>
                    setExpanded((prev) => {
                      const n = new Set(prev);
                      if (n.has(id)) n.delete(id);
                      else n.add(id);
                      return n;
                    })
                  }
                />
              ))}
            </ul>
          )}
          <div className="mt-4 flex items-center justify-between text-sm text-muted">
            <span>{t("start.selected", { n: selectedTotal })}</span>
            <button className="btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              {t("start.clear")}
            </button>
          </div>
        </div>
      )}

      {tab === "sets" && (
        <ul className="flex flex-col gap-2">
          {sets.length === 0 && <li className="card text-muted">{t("start.no_sets")}</li>}
          {sets.map((s) => (
            <li key={s.id} className="card flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold">{s.title}</div>
                <div className="text-sm text-muted">{t("common.count_questions", { n: s.questionCount ?? 0 })}</div>
              </div>
              {examOnly ? (
                user ? (
                  <ExamEntryButton setId={s.id} className="btn-primary btn-sm" />
                ) : (
                  <span className="text-sm text-muted">{t("exam.login_required")}</span>
                )
              ) : (
                <div className="flex gap-2">
                  {user && <ExamEntryButton setId={s.id} />}
                  <Link href={`/quiz?set=${s.id}&count=all&order=seq`} className="btn-secondary btn-sm">
                    {t("start.in_order")}
                  </Link>
                  <Link href={`/quiz?set=${s.id}&count=all&order=random`} className="btn-primary btn-sm">
                    {t("start.random")}
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {tab === "collections" && (
        <CollectionsPanel subject={subject} collections={collections} counts={collectionCounts} user={user} />
      )}

      {tab === "units" && (
        <div className="card flex flex-col gap-4">
          <div>
            <div className="label">{t("start.count")}</div>
            <div className="flex gap-2">
              {COUNTS.map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    setCount(c);
                    setOffset(0);
                  }}
                  className={`flex-1 rounded-xl border py-2 font-semibold ${count === c ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                >
                  {c === "all" ? t("common.all") : c}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">{t("start.order")}</div>
            <div className="flex gap-2">
              {(
                [
                  ["seq", t("start.in_order")],
                  ["random", t("start.random")],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setOrder(k)}
                  className={`flex-1 rounded-xl border py-2 font-semibold ${order === k ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">{t("start.difficulty")}</div>
            <div className="flex flex-wrap gap-2">
              {["", ...DIFFICULTIES].map((d) => (
                <button
                  key={d || "all"}
                  onClick={() => setDifficulty(d)}
                  className={`rounded-full border px-3 py-1 text-sm ${difficulty === d ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                >
                  {d ? difficultyLabel(d, lang) : t("common.all")}
                </button>
              ))}
            </div>
          </div>
          {chunks.length > 1 && (
            <div>
              <div className="label">{t("start.range")}</div>
              <div className="flex flex-wrap gap-2">
                {chunks.map((c) => (
                  <button
                    key={c.offset}
                    onClick={() => setOffset(c.offset)}
                    className={`rounded-full border px-3 py-1 text-sm ${offset === c.offset ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <div className="label">{t("start.under")}</div>
            <div className="flex flex-wrap gap-2">
              {[
                ["", t("start.under_all")],
                ["1", t("start.under_unseen")],
                ["2", t("start.under_n", { n: 2 })],
                ["3", t("start.under_n", { n: 3 })],
              ].map(([v, label]) => (
                <button
                  key={v || "all"}
                  onClick={() => setUnder(v)}
                  className={`rounded-full border px-3 py-1 text-sm ${under === v ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted">{t("start.under_desc")}</p>
          </div>
          <div>
            <div className="label">{t("start.pick_numbers")}</div>
            <div className="flex items-center gap-2">
              <input
                className="input w-24 text-center"
                inputMode="numeric"
                placeholder="1"
                value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value.replace(/\D/g, ""))}
              />
              <span className="text-muted">{t("start.from")}</span>
              <input
                className="input w-24 text-center"
                inputMode="numeric"
                placeholder={String(selectedTotal || "")}
                value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value.replace(/\D/g, ""))}
              />
              <span className="text-muted">{t("start.to")}</span>
              {(rangeFrom || rangeTo) && (
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    setRangeFrom("");
                    setRangeTo("");
                  }}
                >
                  {t("start.clear_range")}
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              {customRange
                ? t("start.range_ok", { from: customRange.from, to: customRange.to, n: customRange.to - customRange.from + 1 })
                : (rangeFrom || rangeTo)
                  ? t("start.range_bad")
                  : t("start.range_desc")}
            </p>
          </div>
          <button className="btn-primary text-lg" disabled={selectedTotal === 0 || (!!(rangeFrom || rangeTo) && !customRange)} onClick={start}>
            {selectedTotal === 0 ? t("start.choose_unit") : customRange ? t("start.start_range", { from: customRange.from, to: customRange.to }) : t("common.start")}
          </button>
        </div>
      )}
    </section>
  );
}

/** 단원 우선순위 배지: 1순위가 가장 진하고 내려갈수록 연해진다 */
function PriorityBadge({ p }: { p: number | null | undefined }) {
  const t = useT();
  if (!p) return null;
  const tone = p === 1 ? "bg-accent text-white font-bold" : p === 2 ? "bg-accent-soft text-accent font-semibold" : "border border-border text-muted";
  return (
    <span className={`badge shrink-0 ${tone}`} title={t("start.priority_title")}>
      {t("start.priority", { n: p })}
    </span>
  );
}

type RoundInfo = {
  rounds: number;
  progressed: number;
  total: number;
  perRound: { round: number; correct: number; n: number }[];
  /** 단원 일부만 담은, 끝내지 않은 세션의 진행 (가장 많이 푼 것) */
  partial: { answered: number; covered: number } | null;
};

/** 회독마다 "1회독 17/20 85%" 칩을 하나씩, 진행 중이면 "3회독 중 5/20" 을 덧붙인다. 아직 한 번도 안 풀었으면 없음 */
function RoundBadge({ info }: { info: RoundInfo | undefined }) {
  const t = useT();
  if (!info || (info.rounds === 0 && info.progressed === 0 && !info.partial)) return null;
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {info.perRound.map((r) => {
        const pct = r.n ? Math.round((r.correct / r.n) * 100) : 0;
        const tone = pct >= 80 ? "bg-ok-soft text-ok" : pct >= 60 ? "bg-warn-soft text-warn" : "bg-bad-soft text-bad";
        return (
          <span key={r.round} className={`badge ${tone}`} title={t("start.round_acc_title")}>
            {t("start.round_done", { k: r.round, c: r.correct, n: r.n, pct })}
          </span>
        );
      })}
      {info.progressed > 0 && <span className="badge bg-accent-soft text-accent">{t("start.round_in", { k: info.rounds + 1, p: info.progressed, n: info.total })}</span>}
      {info.progressed === 0 && info.partial && (
        <span className="badge bg-accent-soft text-accent" title={t("start.round_part_title")}>
          {t("start.round_part", { p: info.partial.answered, n: info.partial.covered })}
        </span>
      )}
    </span>
  );
}

function UnitRow({
  node,
  selected,
  expanded,
  total,
  round,
  onToggle,
  onExpand,
}: {
  node: TreeNode<Unit>;
  selected: Set<string>;
  expanded: Set<string>;
  total: Map<string, number>;
  round: Map<string, RoundInfo>;
  onToggle: (n: TreeNode<Unit>) => void;
  onExpand: (id: string) => void;
}) {
  const isOn = selected.has(node.id);
  const hasKids = node.children.length > 0;
  const open = expanded.has(node.id);
  return (
    <li>
      <div className="flex items-center gap-2 py-1" style={{ paddingLeft: node.depth * 16 }}>
        {hasKids ? (
          <button onClick={() => onExpand(node.id)} className="w-6 text-muted" aria-label="펼치기">
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="w-6" />
        )}
        <label className="flex flex-1 cursor-pointer items-center gap-3">
          <input type="checkbox" className="size-5 accent-accent" checked={isOn} onChange={() => onToggle(node)} />
          <span className={isOn ? "font-semibold" : ""}>{unitLabel(node.no, node.title)}</span>
          <PriorityBadge p={node.priority} />
          <span className="ml-auto flex items-center gap-2 text-sm tabular-nums text-muted">
            <RoundBadge info={round.get(node.id)} />
            {total.get(node.id) ?? 0}
          </span>
        </label>
      </div>
      {hasKids && open && (
        <ul>
          {node.children.map((c) => (
            <UnitRow key={c.id} node={c} selected={selected} expanded={expanded} total={total} round={round} onToggle={onToggle} onExpand={onExpand} />
          ))}
        </ul>
      )}
    </li>
  );
}

function CollectionsPanel({
  subject,
  collections,
  counts,
  user,
}: {
  subject: Subject;
  collections: TreeNode<Collection>[];
  counts: Record<string, number>;
  user: { id: string; isAdmin: boolean } | null;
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
            <Link href={`/quiz?collection=${c.id}&count=all&order=random`} className="btn-primary btn-sm">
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
