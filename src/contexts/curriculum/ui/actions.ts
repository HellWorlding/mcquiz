"use server";
import type { Result } from "@/shared/result";
import type { Track } from "../domain/lesson";
import { createTrack, moveTrack, renameTrack } from "../application/tracks";
import { createImageUpload, lessonPageImages, type ImageUploadTicket, type LessonPageImages } from "../application/images";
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

/** 레슨 한 쪽의 그림 서명 주소(10분). 책 보기가 쪽을 넘길 때 그림이 있는 쪽만 부른다 */
export async function lessonPageImagesAction(input: { lessonId: string; page: number }): Promise<Result<LessonPageImages>> {
  if (typeof input?.lessonId !== "string" || typeof input.page !== "number") return { ok: false, error: "입력이 올바르지 않습니다." };
  return lessonPageImages(await sessionImageDeps(), input);
}
