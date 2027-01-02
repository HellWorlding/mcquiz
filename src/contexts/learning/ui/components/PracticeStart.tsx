"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { subtreeIds, type TreeNode } from "@/shared/tree";
import type { Subject, Unit } from "@/contexts/catalog";
import { deleteSessionAction } from "../actions";
import type { UnfinishedSession, UnitAttemptCounts as UnitRounds, UnitProgressRow, UnitRoundScores } from "../../domain/types";
import { DIFFICULTIES, difficultyLabel, isKoreanTitle, rangeLabel } from "@/shared/labels";
import { useLang, useT } from "@/shared/i18n/client";
import { unitRoundInfo } from "../../domain/unit-round-info";
import { partialUnitIds, toggleUnitSelection } from "../../domain/unit-selection";
import { StartHeader } from "./StartHeader";
import { UnitRow } from "./UnitRow";
import { CHECK_PARAM } from "../check-question";
import { quizSessionHref } from "../quiz-address";

type UnitProgress = UnitProgressRow[];

type Props = {
  subject: Subject;
  units: TreeNode<Unit>[];
  unitCounts: Record<string, number>;
  unitRounds: UnitRounds;
  unitProgress: UnitProgress;
  unitRoundScores: UnitRoundScores;
  sessions: UnfinishedSession[];
  /** 로그인 사용자만 단원 "숨기기" (D-053) */
  canHide?: boolean;
  /** 과목 화면 주소 (키워드 주소, 주소 2/4). 인쇄 화면은 그 아래 /print */
  base: string;
};

const COUNTS = ["10", "20", "40", "all"] as const;

/**
 * 문제 풀기 시작 화면: 이어서 풀기, 단원 선택, 거름망. 묶음·세트 선택은 학습자에게 보이지 않는다(D-052).
 * 모의고사 입구는 여기 없다 (모의고사 모드의 ExamSetList). 모의고사 전용 과목은 페이지가 모의고사 화면으로 넘긴다.
 */
export function PracticeStart({ subject, units, unitCounts, unitRounds, unitProgress, unitRoundScores, sessions, canHide = false, base }: Props) {
  const router = useRouter();
  const t = useT();
  const lang = useLang();
  const [sessionPending, startSessionTransition] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [count, setCount] = useState<(typeof COUNTS)[number]>("all");
  const [order, setOrder] = useState<"seq" | "random">("seq");
  const [offset, setOffset] = useState(0);
  const [difficulty, setDifficulty] = useState<string>("");
  const [under, setUnder] = useState<string>(""); // 풀이 횟수 N회 미만만
  // "개념 확인 포함" 거름망: 기본 켬 (캡틴 D-054, 단원 조립에만)
  const [includeCheck, setIncludeCheck] = useState(true);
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

  // 단원별(하위 포함) 회독 상태
  const unitRound = useMemo(() => unitRoundInfo(units, unitRounds, unitProgress, unitRoundScores), [units, unitRounds, unitProgress, unitRoundScores]);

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

  // 하위를 끄면 위 단원도 꺼진다 — 상위가 켜진 채면 끈 하위까지 불려 온다 (unit-selection)
  const toggleUnit = (node: TreeNode<Unit>) => {
    setSelected((prev) => toggleUnitSelection(units, prev, node.id));
    setOffset(0);
  };
  const partial = useMemo(() => partialUnitIds(units, selected), [units, selected]);

  // 상위가 선택된 하위는 빼고 보낸다 (서버가 하위를 다시 펼친다)
  const roots = allUnits.filter((u) => selected.has(u.id) && !(u.parentId && selected.has(u.parentId)));
  const printHref = `${base}/print?${new URLSearchParams({ ...(roots.length ? { units: roots.map((u) => u.id).join(",") } : {}), mode: "questions" }).toString()}`;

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
    if (includeCheck) p.set(CHECK_PARAM, "1");
    if (roots.length) p.set("units", roots.map((u) => u.id).join(","));
    window.dispatchEvent(new CustomEvent("mcquiz:nav-start")); // 위쪽 진행 막대를 바로 켠다 (app/_ui/NavProgress)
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
      <StartHeader subject={subject} />

      {sessions.length > 0 && (
        <div className="card flex flex-col gap-2">
          <div className="font-semibold">{t("start.resume")}</div>
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center gap-2 text-sm">
              <Link href={quizSessionHref(s.id)} className="btn-primary btn-sm">
                {s.title} · {Math.min(s.position + 1, s.total)}/{s.total}
              </Link>
              <span className="text-muted">{new Date(s.updatedAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Seoul" })}</span>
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

      {(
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
                  partial={partial}
                  expanded={expanded}
                  total={unitTotal}
                  round={unitRound}
                  onToggle={toggleUnit}
                  canHide={canHide}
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

      {(
        <label className="card flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-accent" checked={includeCheck} onChange={(e) => setIncludeCheck(e.target.checked)} />
          <span className="min-w-0">
            <span className="block font-semibold">{t("check.include")}</span>
            <span className="block text-xs text-muted">{t("check.include_desc")}</span>
          </span>
        </label>
      )}

      {(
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
          <div className="flex flex-col gap-1 border-t border-border pt-3">
            <Link href={printHref} className="btn-secondary text-center">
              {t("worksheet.link")}
            </Link>
            <p className="text-xs text-muted">{t("worksheet.link_desc")}</p>
          </div>
        </div>
      )}
    </section>
  );
}
