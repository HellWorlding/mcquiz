// knowledge 컨텍스트 공개 API. 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.

// 타입
export type { Source, SourceKind, Chunk } from "./domain/source";
export type { SearchHit, Evidence, SearchMode } from "./domain/search";
export type { AiMode } from "./domain/ai-mode";
export type { AiQuota } from "./domain/quota";
export type { EmbedProgress } from "./domain/embedding";
export type { ChatMessage, ChatSource, ChatLang } from "./domain/chat";
export type { ChatInput, ChatReply, ChatContext, ChatRequest, ChatStreamEvent, ChatStreamOptions } from "./application/chat";
export type { RegisterInput, RegisterResult } from "./application/register-source";
export type { SearchInput, LocateInput, LocateResult } from "./application/search";
export type { EmbedTarget, EmbedOptions } from "./application/embed";
export type { FilePage, SplitResult } from "./application/files";
export type { KnowledgeApi } from "./application/api";
export type { KnowledgeDeps, SubjectFile, CatalogPort, EmbeddingProvider, ChatModel, ChatModelInput, FileStorage, TextExtractor, PdfSplitter } from "./application/ports";

// 순수 함수 (스크립트·다른 컨텍스트가 쓸 수 있는 것)
export { SOURCE_KINDS, toSourceKind } from "./domain/source";
export { sourceLabel, makeSnippet, fuseRrf } from "./domain/search";
export { chunkText, htmlToText, extractSourceUrl } from "./domain/chunk";
export { estimateTokens, EMBEDDING_DIMS } from "./domain/embedding";
export { plainText } from "./domain/plain";

// use case
export { registerSource, registerSources, deleteSource } from "./application/register-source";
export { embedPending, embedStatus } from "./application/embed";
export { listSources, getSource, getSourceWithContent, readChunks } from "./application/sources";
export { searchSources, findEvidence, locateChunk } from "./application/search";
export { chat, chatStream, chatContext, aiQuota, aiMode, parseChatRequest, LESSON_DIALOGUE_DENIED } from "./application/chat";
export { filePage, filePageUrl, hasFileForPage, uploadWholeFile, splitBookFile } from "./application/files";
export { knowledgeApi } from "./application/api";

// 조립

// 다른 컨텍스트의 화면(Learning 의 풀이 화면)이 쓰는 컴포넌트

// 사용자 업로드 파일 판별·정제 (사용자 생성 27)
export { UPLOAD_LIMITS, UPLOAD_REJECT_MESSAGE, extensionKind, exceedsByteLimit, judgeUpload, sanitizeText } from "./domain/upload-file";
export type { UploadKind, UploadRejectCode, DetectedContent, UploadProbe, UploadStage, UploadVerdict } from "./domain/upload-file";

// 사용자 업로드 안전 추출 (사용자 생성 29). 관리자 등록 경로(textExtractor)와 별개
export { classifyTextBytes } from "./domain/upload-file";
export { safeExtract } from "./application/safe-extract";
export type { SafeExtractDeps, SafeExtractInput, SafeExtracted, SafeExtractResult, FileSniffer, PdfExtractor, PdfExtractResult } from "./application/safe-extract";
export { htmlToTextLinear } from "./domain/html-text";
