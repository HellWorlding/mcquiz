import type { ReactNode } from "react";
import type { SceneKind } from "./ErrorScene";

/** 오류 화면 그림 (2026-12-29 그림판 시안 그대로). 꾸밈이라 화면 읽기에서 뺀다 */
function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 280 200" aria-hidden="true" focusable="false" className={className}>
      {children}
    </svg>
  );
}

const BUBBLES = [72, 100, 128, 156].flatMap((cy, row) => [90, 115, 140, 165].map((cx, col) => ({ cx, cy, on: [1, 3, 0, -1][row] === col })));

/** 404: 답안지와 돋보기 */
export function AnswerSheetArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <g transform="rotate(-8 130 105)">
        <rect x="55" y="18" width="150" height="172" rx="10" fill="#fff" stroke="#1e3a8a" strokeWidth="3" />
        <rect x="55" y="18" width="150" height="30" rx="10" fill="#2563eb" />
        <text x="130" y="39" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff">답안지</text>
        <g fill="none" stroke="#1e3a8a" strokeWidth="2.5">
          {BUBBLES.map((b) => (
            <circle key={`${b.cx}-${b.cy}`} cx={b.cx} cy={b.cy} r="8" fill={b.on ? "#1e3a8a" : undefined} />
          ))}
        </g>
      </g>
      <circle cx="200" cy="138" r="32" fill="#fff" fillOpacity=".85" stroke="#1e3a8a" strokeWidth="6" />
      <line x1="223" y1="161" x2="252" y2="190" stroke="#1e3a8a" strokeWidth="11" strokeLinecap="round" />
      <text x="200" y="151" textAnchor="middle" fontSize="36" fontWeight="800" fill="#2563eb">?</text>
    </Svg>
  );
}

/** 401: 자물쇠 채운 공책 */
export function LockedNoteArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="62" y="40" width="156" height="128" rx="8" fill="#4f46e5" stroke="#312e81" strokeWidth="3" />
      <rect x="70" y="160" width="140" height="18" rx="3" fill="#fff" stroke="#312e81" strokeWidth="3" />
      <line x1="78" y1="166" x2="202" y2="166" stroke="#c7cbf5" strokeWidth="2" />
      <line x1="78" y1="172" x2="202" y2="172" stroke="#c7cbf5" strokeWidth="2" />
      <rect x="88" y="60" width="72" height="10" rx="5" fill="#c7d2fe" />
      <rect x="88" y="78" width="48" height="10" rx="5" fill="#c7d2fe" />
      <rect x="130" y="30" width="22" height="152" fill="#312e81" />
      <path d="M126 104 v-14 a15 15 0 0 1 30 0 v14" fill="none" stroke="#312e81" strokeWidth="7" />
      <rect x="114" y="102" width="54" height="44" rx="9" fill="#facc15" stroke="#312e81" strokeWidth="3" />
      <circle cx="141" cy="119" r="6" fill="#312e81" />
      <rect x="138.5" y="121" width="5" height="13" rx="2" fill="#312e81" />
      <path d="M232 50 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 l10 -4 z" fill="#facc15" />
      <path d="M44 120 l3 7 l7 3 l-7 3 l-3 7 l-3 -7 l-7 -3 l7 -3 z" fill="#a5b4fc" />
    </Svg>
  );
}

/** 403: 출입금지 띠를 두른 문 */
export function TapedDoorArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <line x1="30" y1="190" x2="250" y2="190" stroke="#78350f" strokeWidth="3" strokeLinecap="round" />
      <rect x="95" y="22" width="90" height="168" rx="4" fill="#fff" stroke="#78350f" strokeWidth="3" />
      <rect x="107" y="36" width="66" height="60" rx="3" fill="none" stroke="#e5c48a" strokeWidth="2.5" />
      <rect x="107" y="112" width="66" height="64" rx="3" fill="none" stroke="#e5c48a" strokeWidth="2.5" />
      <circle cx="170" cy="112" r="6" fill="#78350f" />
      <g transform="rotate(-16 140 98)">
        <rect x="28" y="84" width="224" height="30" fill="#facc15" stroke="#16181d" strokeWidth="2.5" />
        <text x="140" y="105" textAnchor="middle" fontSize="15" fontWeight="800" fill="#16181d" letterSpacing="3">관계자 외 출입금지</text>
      </g>
      <g transform="rotate(14 140 138)">
        <rect x="40" y="124" width="200" height="26" fill="#facc15" stroke="#16181d" strokeWidth="2.5" />
        <text x="140" y="142" textAnchor="middle" fontSize="13" fontWeight="800" fill="#16181d" letterSpacing="3">ADMIN ONLY</text>
      </g>
    </Svg>
  );
}

const SOFT = { fill: "none", stroke: "#134e4a", strokeLinecap: "round" } as const;
const STEAM = { fill: "none", stroke: "#5eb8aa", strokeWidth: 3, strokeLinecap: "round" } as const;

/** 503: 조는 카드와 커피 */
export function SleepingCardArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="70" y="42" width="116" height="140" rx="14" fill="#fff" stroke="#134e4a" strokeWidth="3" />
      <line x1="86" y1="150" x2="170" y2="150" stroke="#99d6cc" strokeWidth="4" strokeLinecap="round" />
      <line x1="86" y1="164" x2="150" y2="164" stroke="#99d6cc" strokeWidth="4" strokeLinecap="round" />
      <path d="M96 96 q10 8 20 0" {...SOFT} strokeWidth="4" />
      <path d="M140 96 q10 8 20 0" {...SOFT} strokeWidth="4" />
      <path d="M120 120 q8 5 16 0" {...SOFT} strokeWidth="3" />
      <text x="196" y="58" fontSize="24" fontWeight="800" fill="#0f766e">z</text>
      <text x="214" y="38" fontSize="18" fontWeight="800" fill="#0f766e" fillOpacity=".7">z</text>
      <text x="228" y="22" fontSize="13" fontWeight="800" fill="#0f766e" fillOpacity=".45">z</text>
      <rect x="200" y="140" width="38" height="42" rx="6" fill="#0f766e" />
      <path d="M238 150 h6 a9 9 0 0 1 0 18 h-6" fill="none" stroke="#0f766e" strokeWidth="5" />
      <path d="M211 128 q-5 -7 0 -14 q5 -7 0 -14" {...STEAM} />
      <path d="M226 128 q-5 -7 0 -14 q5 -7 0 -14" {...STEAM} />
    </Svg>
  );
}

const PENCIL = { stroke: "#7f1d1d", strokeWidth: 3, strokeLinejoin: "round" } as const;

/** 500: 부러진 연필 */
export function BrokenPencilArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M40 178 l18 -10 l14 12 l16 -14 l14 10 l18 -12 l16 12 l20 -10" fill="none" stroke="#f3a5a5" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <g transform="rotate(-24 100 110)">
        <polygon points="30,110 52,99 52,121" fill="#f5d0a9" {...PENCIL} />
        <polygon points="30,110 37,106.5 37,113.5" fill="#16181d" />
        <path d="M52 99 h76 l-6 6 l6 5 l-5 6 l5 5 h-76 z" fill="#facc15" {...PENCIL} />
      </g>
      <g transform="rotate(22 190 100)">
        <path d="M150 89 l6 6 l-5 6 l5 5 l-6 5 h74 v-22 z" fill="#facc15" {...PENCIL} />
        <rect x="224" y="89" width="10" height="22" fill="#cbd5e1" stroke="#7f1d1d" strokeWidth="3" />
        <rect x="234" y="89" width="18" height="22" rx="5" fill="#f9a8d4" stroke="#7f1d1d" strokeWidth="3" />
      </g>
      <path d="M138 70 l4 -14 M150 66 l10 -10 M128 66 l-8 -11" stroke="#b91c1c" strokeWidth="3.5" strokeLinecap="round" />
    </Svg>
  );
}

/** 504: 모래시계와 초시계 */
export function HourglassArt({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="98" y="20" width="84" height="12" rx="5" fill="#4c1d95" />
      <rect x="98" y="172" width="84" height="12" rx="5" fill="#4c1d95" />
      <path d="M108 32 c0 40 30 50 30 70 c0 20 -30 30 -30 70 M172 32 c0 40 -30 50 -30 70 c0 20 30 30 30 70" fill="#fff" stroke="#4c1d95" strokeWidth="4" />
      <path d="M118 48 h44 c-4 22 -18 34 -22 44 c-4 -10 -18 -22 -22 -44 z" fill="#c4b5fd" />
      <path d="M140 122 c8 14 22 22 26 46 h-52 c4 -24 18 -32 26 -46 z" fill="#8b5cf6" />
      <circle cx="214" cy="70" r="26" fill="#fff" stroke="#4c1d95" strokeWidth="4" />
      <path d="M214 52 v18 l12 8" fill="none" stroke="#6d28d9" strokeWidth="4" strokeLinecap="round" />
      <rect x="208" y="36" width="12" height="8" rx="2" fill="#4c1d95" />
    </Svg>
  );
}

const ART: Record<SceneKind, (p: { className?: string }) => ReactNode> = {
  "404": AnswerSheetArt,
  "401": LockedNoteArt,
  "403": TapedDoorArt,
  "500": BrokenPencilArt,
  "503": SleepingCardArt,
  "504": HourglassArt,
};

/** 그림판에 들어가는 오류별 그림. 자리 크기(280×200 비율)는 lazy-art 의 자리표시와 같다 */
export function SceneArt({ kind }: { kind: SceneKind }) {
  const Art = ART[kind];
  return <Art className="h-auto w-full max-w-[280px] md:max-w-none" />;
}
