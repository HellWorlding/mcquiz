// curriculum 컨텍스트 공개 API (레슨·트랙·키워드 요약, D-049). 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type { ContentStatus, Track, TrackId, LessonMeta, Lesson, KeywordSummary } from "./domain/lesson";
export {
  CONTENT_STATUSES, DEFAULT_TRACK, LESSON_BODY_MAX_BYTES, LESSON_TITLE_MAX, TRACK_NAME_MAX,
  isContentStatus, validateTrackName, validateLessonTitle, validateLessonBody, lessonSlotKey, sortTracks, lessonsOfTrack, moveTrackSorts, nextTrackSlot,
} from "./domain/lesson";
export type { CurriculumDeps, TrackRepo, LessonRepo, KeywordSummaryRepo } from "./application/ports";
export { listTracks, listLessonMeta, lessonForDialogue, type DialogueLesson } from "./application/lessons";
export type { CurriculumApi } from "./application/api";
export type { SummaryKeyword, SummarySection, SummaryView, SummaryUnitRef } from "./domain/summary";
export { readSummaryBody, readUnitPath, orderUnits, pickSummaryTrack, assembleSummaryView, starredOnly } from "./domain/summary";
export { getSummaryView } from "./application/summaries";
export type { RoadmapStop, RoadmapNode, RoadmapLayout, RoadmapTrackOption } from "./domain/roadmap";
export { buildRoadmap, roadmapLayout, roadmapTrackOptions, pickRoadmapTrack, trackParam, DEFAULT_TRACK_PARAM } from "./domain/roadmap";
export { createTrack, renameTrack, moveTrack } from "./application/tracks";
