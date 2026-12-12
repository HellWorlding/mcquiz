"use server";
import type { Result } from "@/shared/result";
import type { Track } from "../domain/lesson";
import { createTrack, moveTrack, renameTrack } from "../application/tracks";
import { createImageUpload, type ImageUploadTicket } from "../application/images";
import { sessionDeps, sessionImageDeps } from "../infrastructure/session-deps";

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

/** 레슨 그림 서명 업로드 주소 (편집자만). 브라우저가 이 주소로 Storage 에 직접 올린다(본문 4.5MB 한도를 피한다) */
export async function createLessonImageUploadAction(input: { subjectId: string; mime: string; size: number }): Promise<Result<ImageUploadTicket>> {
  return createImageUpload(await sessionImageDeps(), input);
}
