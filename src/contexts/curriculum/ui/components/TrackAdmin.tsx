"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { TRACK_NAME_MAX, sortTracks, type Track } from "../../domain/lesson";
import {
  createTrackAction,
  moveTrackAction,
  renameTrackAction,
} from "../actions";

/** 편집자 전용: 트랙 만들기·이름 바꾸기·순서. 쓰기 권한은 서버(RLS)가 다시 확인한다 */
export function TrackAdmin({
  subjectId,
  tracks,
}: {
  subjectId: string;
  tracks: Track[];
}) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const list = sortTracks(tracks);

  const run = (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    after?: () => void,
  ) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : (r.error ?? t("roadmap.track_failed")));
      if (r.ok) after?.();
      router.refresh();
    });

  return (
    <details className="card">
      <summary className="cursor-pointer font-bold">
        {t("roadmap.tracks_admin")}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm text-muted">{t("roadmap.tracks_admin_hint")}</p>
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad"
          >
            {error}
          </p>
        )}
        {list.length === 0 ? (
          <p className="text-sm text-muted">{t("roadmap.track_none")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {list.map((tr, i) => (
              <TrackRow
                key={`${tr.id}:${tr.name}`}
                track={tr}
                first={i === 0}
                last={i === list.length - 1}
                pending={pending}
                subjectId={subjectId}
                run={run}
              />
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => createTrackAction({ subjectId, name }),
              () => setName(""),
            );
          }}
        >
          <input
            className="input"
            aria-label={t("roadmap.track_new")}
            placeholder={t("roadmap.track_new")}
            maxLength={TRACK_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn-primary shrink-0"
            disabled={pending || !name.trim()}
          >
            {t("roadmap.track_add")}
          </button>
        </form>
      </div>
    </details>
  );
}

function TrackRow({
  track,
  first,
  last,
  pending,
  subjectId,
  run,
}: {
  track: Track;
  first: boolean;
  last: boolean;
  pending: boolean;
  subjectId: string;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>) => void;
}) {
  const t = useT();
  const [name, setName] = useState(track.name);
  return (
    <li className="flex flex-col gap-2 py-2">
      <input
        className="input"
        aria-label={t("roadmap.track_rename_label")}
        maxLength={TRACK_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex gap-2">
        <button
          className="btn-secondary btn-sm mr-auto"
          disabled={pending || !name.trim() || name.trim() === track.name}
          onClick={() =>
            run(() => renameTrackAction({ subjectId, trackId: track.id, name }))
          }
        >
          {t("roadmap.track_rename")}
        </button>
        <button
          className="btn-secondary btn-sm"
          aria-label={`${track.name} ${t("roadmap.track_up")}`}
          disabled={pending || first}
          onClick={() =>
            run(() =>
              moveTrackAction({
                subjectId,
                trackId: track.id,
                direction: "up",
              }),
            )
          }
        >
          ↑
        </button>
        <button
          className="btn-secondary btn-sm"
          aria-label={`${track.name} ${t("roadmap.track_down")}`}
          disabled={pending || last}
          onClick={() =>
            run(() =>
              moveTrackAction({
                subjectId,
                trackId: track.id,
                direction: "down",
              }),
            )
          }
        >
          ↓
        </button>
      </div>
    </li>
  );
}
