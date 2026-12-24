"use client";
import type { TreeNode } from "@/shared/tree";
import type { Unit } from "@/contexts/catalog";
import { unitLabel } from "@/shared/labels";
import { useT } from "@/shared/i18n/client";
import type { UnitRoundInfo as RoundInfo } from "../../domain/unit-round-info";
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

/** 단원 트리의 한 줄 (하위 단원은 펼쳤을 때만). 문제 풀기 시작 화면의 단원 탭이 쓴다 */
export function UnitRow({
  node,
  selected,
  expanded,
  total,
  round,
  onToggle,
  onExpand,
  canHide = false,
}: {
  node: TreeNode<Unit>;
  selected: Set<string>;
  expanded: Set<string>;
  total: Map<string, number>;
  round: Map<string, RoundInfo>;
  onToggle: (n: TreeNode<Unit>) => void;
  onExpand: (id: string) => void;
  /** 로그인 사용자만 "숨기기" 를 보인다 (D-053) */
  canHide?: boolean;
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
        {canHide && <HideButton kind="unit" targetId={node.id} name={unitLabel(node.no, node.title)} />}
      </div>
      {hasKids && open && (
        <ul>
          {node.children.map((c) => (
            <UnitRow key={c.id} node={c} selected={selected} expanded={expanded} total={total} round={round} onToggle={onToggle} onExpand={onExpand} canHide={canHide} />
          ))}
        </ul>
      )}
    </li>
  );
}
