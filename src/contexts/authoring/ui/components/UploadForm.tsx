"use client";
import { useRef, useState } from "react";
import { useT } from "@/shared/i18n/client";
import { validateBrief, BRIEF_LIMITS, visibleLength } from "../../domain/brief";
import { checkFile, displayEstimate, errorKey, DIFFICULTY_PRESETS, type DifficultyPreset, type UploadFormInfo } from "../upload-form-rules";
import { submitUpload } from "../upload-client";

export function UploadForm({ info }: { info: UploadFormInfo }) {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null); // 오류 코드(문구는 렌더 때 번역)
  const attempt = useRef<{ sig: string; id: string } | null>(null); // 같은 입력의 재제출은 같은 requestId (서버 멱등)
  const busyRef = useRef(false);
  const [choiceCount, setChoiceCount] = useState<"4" | "5">("4");
  const [kind, setKind] = useState<"concept" | "memorize">("concept");
  const [preset, setPreset] = useState<DifficultyPreset>("basic");
  const [count, setCount] = useState(String(BRIEF_LIMITS.defaultCount));
  const [unitName, setUnitName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); // 오류 코드
  const [jobId, setJobId] = useState<string | null>(null);

  if (!info.enabled) return null;

  const countNum = count.trim() === "" ? NaN : Number(count);
  const estimate = displayEstimate(info.perQuestionUsd, countNum);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setFileError(checkFile(f, info));
    setError(null);
  };

  const msg = (code: string) => t(errorKey(code), { mb: Math.floor(info.maxBytes / 1024 / 1024), max: code.startsWith("note") ? BRIEF_LIMITS.noteMax : code === "count" ? BRIEF_LIMITS.maxCount : BRIEF_LIMITS.unitNameMax });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    setError(null);
    if (!file) return setError("pick_file");
    const fe = checkFile(file, info);
    if (fe) return setFileError(fe);
    const mix = { ...DIFFICULTY_PRESETS[preset] } as Record<string, number>;
    const v = validateBrief({ choiceCount: Number(choiceCount), kind, mix, count: countNum, unitName, note });
    if (!v.ok) return setError(v.code);
    const sig = JSON.stringify([file.name, file.size, file.lastModified, v.data]);
    if (attempt.current?.sig !== sig) attempt.current = { sig, id: crypto.randomUUID() };
    busyRef.current = true;
    setBusy(true);
    const r = await submitUpload(file, { ...v.data, mix: v.data.mix as Record<string, number> }, attempt.current.id);
    busyRef.current = false;
    setBusy(false);
    if (r.ok) setJobId(r.jobId);
    else setError(r.code);
  };

  if (jobId) return <p className="card break-words">{t("authoring.upload.accepted", { id: jobId })}</p>;

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <section className="card flex flex-col gap-2">
        <span className="label">{t("authoring.upload.file")}</span>
        <input id="up-file" className="peer sr-only" type="file" accept={info.extensions.map((x) => `.${x}`).join(",")} onChange={onFile} aria-describedby="up-file-hint" aria-invalid={fileError !== null} />
        <label htmlFor="up-file" className="btn-secondary min-h-11 cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50">{t("authoring.upload.choose")}</label>
        <p className="break-all text-sm" aria-live="polite">{file ? file.name : t("authoring.upload.no_file")}</p>
        <p id="up-file-hint" className="break-words text-sm text-muted">{t("authoring.upload.file_hint", { mb: Math.floor(info.maxBytes / 1024 / 1024) })}</p>
        {fileError && <p role="alert" className="break-words text-sm text-bad">{msg(fileError)}</p>}
        <p className="break-words text-sm font-semibold">{t("authoring.upload.no_store")}</p>
      </section>

      <section className="card grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="up-cc" className="label">{t("authoring.upload.choice_count")}</label>
          <select id="up-cc" className="input" value={choiceCount} onChange={(e) => setChoiceCount(e.target.value === "5" ? "5" : "4")}>
            <option value="4">{t("authoring.upload.choice_4")}</option>
            <option value="5">{t("authoring.upload.choice_5")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="up-kind" className="label">{t("authoring.upload.kind")}</label>
          <select id="up-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value === "memorize" ? "memorize" : "concept")}>
            <option value="concept">{t("authoring.upload.kind_concept")}</option>
            <option value="memorize">{t("authoring.upload.kind_memorize")}</option>
          </select>
        </div>
        <div className="col-span-2">
          <label htmlFor="up-diff" className="label">{t("authoring.upload.difficulty")}</label>
          <select id="up-diff" className="input" value={preset} onChange={(e) => setPreset(e.target.value as DifficultyPreset)}>
            <option value="easy">{t("authoring.upload.diff_easy")}</option>
            <option value="basic">{t("authoring.upload.diff_basic")}</option>
            <option value="hard">{t("authoring.upload.diff_hard")}</option>
          </select>
        </div>
        <div className="col-span-2">
          <label htmlFor="up-count" className="label">{t("authoring.upload.count")} (1~{BRIEF_LIMITS.maxCount})</label>
          <input id="up-count" className="input" type="number" inputMode="numeric" min={1} max={BRIEF_LIMITS.maxCount} value={count} onChange={(e) => setCount(e.target.value)} />
        </div>
        <div className="col-span-2">
          <label htmlFor="up-unit" className="label">{t("authoring.upload.unit")}</label>
          <input id="up-unit" className="input" maxLength={BRIEF_LIMITS.unitNameMax * 2} value={unitName} onChange={(e) => setUnitName(e.target.value)} />
        </div>
        <div className="col-span-2">
          <label htmlFor="up-note" className="label">{t("authoring.upload.note")}</label>
          <input id="up-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="mt-1 text-right text-xs text-muted tabular-nums">{t("authoring.upload.note_count", { n: visibleLength(note), max: BRIEF_LIMITS.noteMax })}</p>
        </div>
      </section>

      {estimate !== null && <p className="break-words text-sm text-muted">{t("authoring.upload.estimate", { usd: estimate.toFixed(2) })}</p>}
      {error && <p role="alert" className="card break-words text-bad">{error === "pick_file" ? t("authoring.upload.pick_file") : msg(error)}</p>}
      <button type="submit" className="btn-primary" disabled={busy || fileError !== null}>
        {busy ? t("authoring.upload.submitting") : t("authoring.upload.submit")}
      </button>
    </form>
  );
}
