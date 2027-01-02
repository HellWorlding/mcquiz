"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import type { TreeNode } from "@/shared/tree";
import type { Unit } from "@/contexts/catalog";
import { unitLabel } from "@/shared/labels";
import { useT } from "@/shared/i18n/client";
import type { UnitRoundInfo as RoundInfo } from "../../domain/unit-round-info";
import { remainingRoundHref } from "../quiz-address";
import { HideButton } from "./HideButton";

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

/** 정답률 색: 칩·막대 채움·글자 (Tailwind 가 찾도록 클래스는 글자 그대로) */
const accTone = (pct: number) =>
  pct >= 80
    ? { chip: "bg-ok-soft text-ok", fill: "bg-ok", text: "text-ok" }
    : pct >= 60
      ? { chip: "bg-warn-soft text-warn", fill: "bg-warn", text: "text-warn" }
      : { chip: "bg-bad-soft text-bad", fill: "bg-bad", text: "text-bad" };
const pctOf = (c: number, n: number) => (n ? Math.round((c / n) * 100) : 0);
/** 회독 표시를 그릴 것이 있는가 (한 번도 안 풀었으면 없음) */
const hasRound = (info: RoundInfo | undefined): info is RoundInfo => !!info && (info.rounds > 0 || info.progressed > 0 || !!info.partial);

/** 일부만 담은 세션의 진행 칩 "일부 3/10" (기록 진행이 0 일 때만) */
function PartialChip({ info, className }: { info: RoundInfo; className: string }) {
  const t = useT();
  if (info.progressed > 0 || !info.partial) return null;
  return (
    <span className={`badge bg-accent-soft text-accent ${className}`} title={t("start.round_part_title2")}>
      {t("start.round_part", { p: info.partial.answered, n: info.partial.covered })}
    </span>
  );
}

/** 가는 막대 하나: "1회독 ▬▬▬ 15/18 83%". width = 막대 채움(%), text = 막대 뒤 글자 */
function Bar({ label, width, text, fill, title }: { label: string; width: number; text: ReactNode; fill: string; title: string }) {
  return (
    <span className="flex items-center gap-1 whitespace-nowrap" title={title}>
      {label}
      <span aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-border">
        <span className={`block h-full rounded-full ${fill}`} style={{ width: `${width}%` }} />
      </span>
      {text}
    </span>
  );
}

/** 진행 중 회독의 정답률 " · 정답 2/2 100%"(폰) / " · 정답 100%"(PC 막대 옆). 그 회독에서 푼 것이 없으면 없음 */
function NextAcc({ info, short = false }: { info: RoundInfo; short?: boolean }) {
  const t = useT();
  const { correct: c, n } = info.nextScore;
  if (n === 0) return null;
  const pct = pctOf(c, n);
  return (
    <>
      {" · "}
      <span className={accTone(pct).text}>{short ? t("start.round_acc_pct", { pct }) : t("start.round_acc", { c, n, pct })}</span>
    </>
  );
}

/** PC(md 이상): 끝난 회독과 진행 중 회독을 회독별 가는 막대로 나란히 */
function RoundBars({ info }: { info: RoundInfo | undefined }) {
  const t = useT();
  if (!hasRound(info) || (info.rounds === 0 && info.progressed === 0)) return null;
  return (
    <span className="hidden flex-wrap justify-end gap-3 md:flex">
      {info.perRound.map((r) => {
        const pct = pctOf(r.correct, r.n);
        const tone = accTone(pct);
        return (
          // 끝난 회독: 막대는 가득, 글자는 폰 칩과 같은 정답 수 "{c}/{n} {pct}%"
          <Bar
            key={r.round}
            label={t("start.round_bar", { k: r.round })}
            width={100}
            text={
              <>
                {r.correct}/{r.n} <span className={tone.text}>{pct}%</span>
              </>
            }
            fill={tone.fill}
            title={t("start.round_done_mark", { k: r.round, c: r.correct, n: r.n, pct })}
          />
        );
      })}
      {info.progressed > 0 && (
        <Bar
          label={t("start.round_bar", { k: info.rounds + 1 })}
          width={pctOf(info.progressed, info.total)}
          text={
            <>
              {info.progressed}/{info.total}
              <NextAcc info={info} short />
            </>
          }
          fill="bg-accent"
          title={t("start.round_in", { k: info.rounds + 1, p: info.progressed, n: info.total })} />
      )}
    </span>
  );
}

/**
 * 회독 둘째 줄. 폰: 끝난 회독 칩 "1회독 ✓ 17/20 85%" + "2회독 중 6/18 · 남은 12문항" + 남은 문항 풀기 (제목 줄을 좁히지 않게 따로).
 * PC: 끝난·진행 회독은 첫 줄 막대(RoundBars)가 보이므로 "남은 N문항" + 버튼만. 회독 기록이 없으면 줄이 없다
 */
function RoundLine({ info, subjectId, unitId, unitName, indent }: { info: RoundInfo | undefined; subjectId: string; unitId: string; unitName: string; indent: number }) {
  const t = useT();
  if (!hasRound(info)) return null;
  const next = info.progressed > 0 && info.remaining > 0;
  const k = info.rounds + 1;
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 pb-1 text-sm tabular-nums ${next ? "" : "md:hidden"}`} style={{ paddingLeft: indent }}>
      {info.perRound.map((r) => {
        const pct = pctOf(r.correct, r.n);
        return (
          <span key={r.round} className={`badge md:hidden ${accTone(pct).chip}`} title={t("start.round_acc_title")}>
            {t("start.round_done_mark", { k: r.round, c: r.correct, n: r.n, pct })}
          </span>
        );
      })}
      <PartialChip info={info} className="md:hidden" />
      {next && (
        <>
          <span className="min-w-0 text-accent">
            <span className="md:hidden">
              {t("start.round_in", { k, p: info.progressed, n: info.total })}
              <NextAcc info={info} /> ·{" "}
            </span>
            {t("start.round_left", { n: info.remaining })}
          </span>
          <Link
            href={remainingRoundHref(subjectId, unitId, info.rounds)}
            prefetch={false}
            className="btn-secondary btn-sm min-h-11"
            title={t("start.round_left_go_title", { k })}
            aria-label={t("start.round_left_go_aria", { unit: unitName })}
          >
            {t("start.round_left_go")}
          </Link>
        </>
      )}
    </div>
  );
}

/** 단원 트리의 한 줄 (하위 단원은 펼쳤을 때만). 문제 풀기 시작 화면의 단원 탭이 쓴다 */
export function UnitRow({
  node,
  selected,
  partial,
  expanded,
  total,
  round,
  onToggle,
  onExpand,
  canHide = false,
}: {
  node: TreeNode<Unit>;
  selected: Set<string>;
  /** 일부 하위만 켜진 단원: 체크박스를 "일부"(가로줄)로 보인다 */
  partial: Set<string>;
  expanded: Set<string>;
  total: Map<string, number>;
  round: Map<string, RoundInfo>;
  onToggle: (n: TreeNode<Unit>) => void;
  onExpand: (id: string) => void;
  /** 로그인 사용자만 "숨기기" 를 보인다 (D-053) */
  canHide?: boolean;
}) {
  const isOn = selected.has(node.id);
  const isPartial = partial.has(node.id);
  const hasKids = node.children.length > 0;
  const open = expanded.has(node.id);
  const info = round.get(node.id);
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
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-accent"
            checked={isOn}
            ref={(el) => {
              if (el) el.indeterminate = isPartial;
            }}
            onChange={() => onToggle(node)}
          />
          <span className={`min-w-0 flex-1 break-words ${isOn ? "font-semibold" : ""}`}>{unitLabel(node.no, node.title)}</span>
          <PriorityBadge p={node.priority} />
          <span className="ml-auto flex items-center gap-2 text-sm tabular-nums text-muted">
            {info && <PartialChip info={info} className="hidden md:inline-flex" />}
            <RoundBars info={info} />
            {total.get(node.id) ?? 0}
          </span>
        </label>
        {canHide && <HideButton kind="unit" targetId={node.id} name={unitLabel(node.no, node.title)} />}
      </div>
      {/* 펼치기 칸(w-6) + 간격(gap-2) 만큼 들여 체크박스 줄에 맞춘다 */}
      <RoundLine info={info} subjectId={node.subjectId} unitId={node.id} unitName={unitLabel(node.no, node.title)} indent={node.depth * 16 + 32} />
      {hasKids && open && (
        <ul>
          {node.children.map((c) => (
            <UnitRow key={c.id} node={c} selected={selected} partial={partial} expanded={expanded} total={total} round={round} onToggle={onToggle} onExpand={onExpand} canHide={canHide} />
          ))}
        </ul>
      )}
    </li>
  );
}
