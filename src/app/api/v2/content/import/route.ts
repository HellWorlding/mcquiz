import { handleContentImport } from "@/contexts/curriculum/ui/content-route";

/** 레슨·요약 반입 (kind lesson|summary, mode check|commit). 관리자·개인 과목 주인만 (DB 가 정한다) */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const POST = handleContentImport;
