// curriculum 컨텍스트 공개 API (레슨·트랙·키워드 요약, D-049). 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type { ContentStatus, Track, TrackId, LessonMeta, Lesson, KeywordSummary } from "./domain/lesson";
export {
  CONTENT_STATUSES, DEFAULT_TRACK, LESSON_BODY_MAX_BYTES, LESSON_TITLE_MAX, TRACK_NAME_MAX,
  isContentStatus, validateTrackName, validateLessonTitle, validateLessonBody, lessonSlotKey, sortTracks, lessonsOfTrack, moveTrackSorts, nextTrackSlot,
} from "./domain/lesson";
export type { CurriculumDeps, TrackRepo, LessonRepo, LessonAddressRepo, KeywordSummaryRepo } from "./application/ports";
export { lessonSegment, lessonHref, summaryUnitHref, printHref } from "./domain/address";
export { resolveLessonSegment, type LessonAddressDeps, type LessonLocation } from "./application/address";
export { listTracks, listLessonMeta, lessonForDialogue, type DialogueLesson } from "./application/lessons";
export type { CurriculumApi } from "./application/api";
export type { SummaryKeyword, SummarySection, SummaryView, SummaryUnitRef } from "./domain/summary";
export { parseFrontMatter } from "./domain/content-doc";
export { readSummaryBody, readUnitPath, orderUnits, pickSummaryTrack, assembleSummaryView, starredOnly } from "./domain/summary";
export type { NextLesson, RoadmapStop, RoadmapNode, RoadmapLayout, RoadmapTrackOption } from "./domain/roadmap";
export { nextLessonOf, buildRoadmap, roadmapLayout, roadmapTrackOptions, pickRoadmapTrack, trackParam, DEFAULT_TRACK_PARAM } from "./domain/roadmap";
export { createTrack, renameTrack, moveTrack } from "./application/tracks";
export { getSummaryView, getGuestSummaryView, getSummaryMap, getGuestSummaryMap, getSummaryUnit, getGuestSummaryUnit } from "./application/summaries";
export type { SummaryMapPage, SummaryMapPageStop, SummaryUnitPage, SummaryMapInput, SummaryUnitInput } from "./application/summaries";
export type { SummaryIndexRow, SummaryCountRow, SummaryCounts, SummaryMapStop } from "./domain/summary-unit";
export { summaryMapStops, summaryNeighbors, unitsWithSummary, countSummaryBody, unitSummaryCounts, summaryUnitParam, summaryMapPath, summaryUnitPath } from "./domain/summary-unit";
export type { ContentDeps, ContentRepo, ContentResult, LessonImportInput, LessonImportOutcome, CheckQuestionInput } from "./application/ports";
export type { ContentKind, ImportMode, ContentFormat, ImportContentInput, ContentImportReport, LessonImportReport, SummaryImportReport, ContentExport, ExportedItem } from "./application/content";
export type { KeywordsImportInput, KeywordsImportReport } from "./application/keywords";
export { importKeywords } from "./application/keywords";
export { importContent, exportContent, CHECK_RECOMMENDED, CHECK_MAX } from "./application/content";
export { LESSON_FORMAT, SUMMARY_FORMAT, CONTENT_DOC_MAX_BYTES, resolveUnitPath, parseLessonMd, parseLessonJson } from "./domain/content-doc";
export { parseSummaryDoc } from "./domain/summary-doc";
export { lessonPages, lessonPageCount, LESSON_MAX_PAGES, PAGE_BREAK } from "./domain/lesson-pages";
export { replaceImages } from "./domain/lesson-markdown";
export { clampPage } from "./domain/lesson-reader";
export type { ImageDeps, ImageRepo } from "./application/ports";
export { lessonPageImages, createImageUpload, type LessonPageImages, type ImageUploadTicket } from "./application/images";
export { extractImageRefs, imagePathOf, imageRefOf, planImageUpload, IMAGE_BUCKET, IMAGE_REF_PREFIX, IMAGE_MAX_BYTES, IMAGE_MIMES, IMAGE_URL_TTL_SECONDS } from "./domain/lesson-images";
export { printPath, printPathOfKind, buildPrintLessons, type PrintLesson, type PrintMode } from "./domain/lesson-print";
export { getLessonPrintView, type LessonPrintView } from "./application/print";
