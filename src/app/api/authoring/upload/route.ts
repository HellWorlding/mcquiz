import { uploadHandler } from "@/contexts/authoring/server";

/** 자료 업로드 입구. 원본은 메모리에서만 처리하고 저장하지 않는다(UG12) */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const POST = uploadHandler;
