"use client";
import { useState } from "react";
import { browserDb } from "@/shared/db/browser";
import { IMAGE_BUCKET, IMAGE_MIMES } from "../../domain/lesson-images";
import { createLessonImageUploadAction } from "../actions";

/** 편집자 전용: 그림 한 장을 Storage 에 직접 올리고 본문에 붙일 `![](mcq-image:…)` 줄을 보여 준다. 권한은 서버·storage 정책이 다시 확인한다 */
export function LessonImageUpload({ subjectId }: { subjectId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snippet, setSnippet] = useState<string | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSnippet(null);
    const ticket = await createLessonImageUploadAction({ subjectId, mime: file.type, size: file.size });
    if (!ticket.ok) {
      setError(ticket.error);
    } else {
      const { error: upErr } = await browserDb().storage.from(IMAGE_BUCKET).uploadToSignedUrl(ticket.data.path, ticket.data.token, file, { contentType: ticket.data.mime });
      if (upErr) setError("그림을 올리지 못했습니다. 잠시 뒤 다시 시도하세요.");
      else setSnippet(`![그림 설명](${ticket.data.ref})`);
    }
    setBusy(false);
  }

  return (
    <div className="card space-y-2 p-3 text-sm">
      <label className="label" htmlFor="lesson-image-file">레슨 그림 올리기 (PNG·JPEG·WebP·GIF, 2MB 까지)</label>
      <input id="lesson-image-file" type="file" accept={IMAGE_MIMES.join(",")} disabled={busy} onChange={(e) => void onPick(e.target.files?.[0])} />
      {error && <p role="alert" className="text-bad">{error}</p>}
      {snippet && (
        <p>
          본문에 붙이세요: <code className="break-all">{snippet}</code>
        </p>
      )}
    </div>
  );
}
