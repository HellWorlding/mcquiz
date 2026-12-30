/** 페이지 데이터가 오기 전의 틀. 0.3초 안에 내용이 오면 보이지 않는다 (2026-12-26 결정, app/_ui/nav-timing.ts) */
import { GenericShell } from "@/app/_ui/GenericShell";

export default function Loading() {
  return <GenericShell />;
}
