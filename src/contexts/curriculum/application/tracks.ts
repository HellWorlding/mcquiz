import { err, ok, type Result } from "@/shared/result";
import { moveTrackSorts, nextTrackSlot, sortTracks, validateTrackName, type Track } from "../domain/lesson";
import type { CurriculumDeps } from "./ports";

const LOGIN = "로그인이 필요합니다.";
const DENIED = "트랙을 고칠 권한이 없습니다.";

/** 저장소가 던진 메시지를 사람이 읽을 말로 */
function writeError(e: unknown, what: string): string {
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("tracks_subject_name_key")) return "같은 이름의 트랙이 이미 있습니다.";
  if (m.includes("track_limit")) return "트랙은 과목당 20개까지입니다.";
  if (m.includes("row-level security")) return DENIED;
  return `${what}: ${m}`;
}

async function attempt<T>(run: () => Promise<Result<T>>, what: string): Promise<Result<T>> {
  try {
    return await run();
  } catch (e) {
    return err(writeError(e, what));
  }
}

/** 트랙 만들기 (편집자만: 관리자 또는 개인 과목 주인). 맨 뒤 순서·다음 단계로 들어간다 */
export async function createTrack(deps: CurriculumDeps, input: { subjectId: string; name: string }): Promise<Result<Track>> {
  if (!deps.user) return err(LOGIN);
  const name = validateTrackName(input.name);
  if (!name.ok) return name;
  return attempt(async () => {
    const slot = nextTrackSlot(await deps.tracks.list(input.subjectId));
    const made = await deps.tracks.create({ subjectId: input.subjectId, name: name.data, ...slot });
    return made ? ok(made) : err(DENIED);
  }, "트랙을 만들지 못했습니다");
}

/** 트랙 이름 바꾸기. 반영된 행이 없으면(권한 없음·없는 트랙) 실패 */
export async function renameTrack(deps: CurriculumDeps, input: { subjectId: string; trackId: string; name: string }): Promise<Result<Track>> {
  if (!deps.user) return err(LOGIN);
  const name = validateTrackName(input.name);
  if (!name.ok) return name;
  return attempt(async () => {
    const done = await deps.tracks.rename(input.subjectId, input.trackId, name.data);
    return done ? ok(done) : err(DENIED);
  }, "트랙 이름을 바꾸지 못했습니다");
}

/** 트랙 순서를 한 칸 옮기기. 끝에서 더 못 옮기면 아무것도 안 하고 성공. 반영 행 수가 모자라면 실패 */
export async function moveTrack(deps: CurriculumDeps, input: { subjectId: string; trackId: string; direction: "up" | "down" }): Promise<Result<Track[]>> {
  if (!deps.user) return err(LOGIN);
  return attempt(async () => {
    const tracks = await deps.tracks.list(input.subjectId);
    if (!tracks.some((t) => t.id === input.trackId)) return err("트랙을 찾지 못했습니다.");
    const changes = moveTrackSorts(tracks, input.trackId, input.direction);
    if (changes.length === 0) return ok(sortTracks(tracks));
    const n = await deps.tracks.setSorts(input.subjectId, changes);
    if (n < changes.length) return err(DENIED);
    const sorts = new Map(changes.map((c) => [c.id, c.sort]));
    return ok(sortTracks(tracks.map((t) => ({ ...t, sort: sorts.get(t.id) ?? t.sort }))));
  }, "트랙 순서를 바꾸지 못했습니다");
}
