"use server";
import type { Result } from "@/shared/result";
import type { Track } from "../domain/lesson";
import { createTrack, moveTrack, renameTrack } from "../application/tracks";
import { sessionDeps } from "../infrastructure/session-deps";

/** 트랙 만들기 (편집자만, 권한은 RLS) */
export async function createTrackAction(input: { subjectId: string; name: string }): Promise<Result<Track>> {
  return createTrack(await sessionDeps(), input);
}

export async function renameTrackAction(input: { subjectId: string; trackId: string; name: string }): Promise<Result<Track>> {
  return renameTrack(await sessionDeps(), input);
}

export async function moveTrackAction(input: { subjectId: string; trackId: string; direction: "up" | "down" }): Promise<Result<Track[]>> {
  return moveTrack(await sessionDeps(), input);
}
