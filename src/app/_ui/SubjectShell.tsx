import { GenericShell } from "./GenericShell";
import { ShellTitle } from "./ShellTitle";

/**
 * 과목 화면(/learn/<mode>/<대분류>/<과목>) 틀 (2026-12-26 결정): 과목 카드를 눌러 왔으면 제목에 그 과목 이름, 아니면 회색 막대.
 * 이름은 누른 링크의 data-shell-title 에서 온다 — 과목마다 미리 받는 틀에 목록을 싣지 않으려고(링크 미리 받기 크기).
 */
export function SubjectShell() {
  return <GenericShell title={<ShellTitle />} />;
}
