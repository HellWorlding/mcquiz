import { handleContentExport } from "@/contexts/curriculum/ui/content-route";

/** 레슨·요약 내보내기 (?kind=&subject_id=&format=md|json). 관리자·개인 과목 주인만 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = handleContentExport;
