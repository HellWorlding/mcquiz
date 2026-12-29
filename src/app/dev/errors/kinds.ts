/** 미리보기 종류. "use client" 파일에서 내보내면 서버 페이지에서는 값이 아니라 클라이언트 참조가 되므로 따로 둔다 */
export const PREVIEW_KINDS = ["404", "401", "403", "500", "503", "503-offline", "504"] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];
