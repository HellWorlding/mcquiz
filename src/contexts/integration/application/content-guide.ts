/**
 * 레슨·키워드 요약 문서 형식 안내 (MCP get_authoring_guide 에 덧붙인다)와 한 번 호출의 크기 상한.
 * 형식의 진실은 curriculum 의 파서(parseLessonMd/Json, parseSummaryDoc)이고, 이 글은 그 요약이다.
 * 형식 이름·버전 문자열(LESSON_FORMAT, SUMMARY_FORMAT)은 호출하는 쪽이 넘긴다 (이 파일은 다른 컨텍스트를 import 하지 않는다).
 */

/** import_content·export_content 한 번 호출의 본문 합계 상한 (UTF-8 바이트) */
export const CONTENT_CALL_MAX_BYTES = 3 * 1024 * 1024;
/** import_content 한 번에 받는 문서 수 상한 */
export const CONTENT_IMPORT_MAX_DOCS = 30;

export const byteLength = (s: string): number => new TextEncoder().encode(s).length;

export function contentGuide(formats: { lesson: string; summary: string }): string {
  return `

# 레슨·키워드 요약 문서 형식 (import_content / export_content)

문항이 아니라 학습 글(레슨)과 키워드 요약을 넣는 형식이다. 문서는 마크다운(앞머리 --- 와 본문) 또는 JSON 으로 보낸다. 그림은 아직 지원하지 않는다(본문 글만).
쓰기 권한은 관리자 또는 자기 개인 과목의 주인이다 (DB 가 판정한다). 단원은 새로 만들지 않는다: unit_path 가 기존 단원과 맞지 않으면 실패하니 list_units 의 path 를 그대로 쓴다.
항상 mode=check 로 먼저 검사한 뒤 mode=commit 으로 저장한다. 한 번에 문서 ${CONTENT_IMPORT_MAX_DOCS}편, 본문 합계 3MB, 문서 한 편은 200KB 까지.

## ${formats.lesson} (kind=lesson)
\`\`\`
---
format: ${formats.lesson}      (선택)
subject_id: <과목 uuid>        (선택. 문서에도 있으면 도구 인자 subject_id 와 같아야 한다)
unit_path: 3장 > 2절            (필수. 단원 경로, 위에서 아래로 ' > ' 로 잇는다)
track: 초급                     (선택. 이미 있는 트랙 이름. 없으면 기본 트랙)
title: 레슨 제목                (필수)
status: published              (선택, draft | published, 기본 published)
---
본문 마크다운. 쪽은 '## ' 제목마다 나뉜다(또는 <!-- page --> 줄).

## 개념 확인
### 1. 질문문
- [x] 정답 선지
- [ ] 오답 선지
\`\`\`
'## 개념 확인' 줄부터 끝까지는 문항 마크다운 문서 형식(위 문항 형식과 같다)이다. 권장 3~5문항, 최대 30문항. 같은 단원·트랙에 다시 보내면 레슨이 갱신되고 version 이 오른다(응답의 checks 에 유지·추가·삭제 개수가 나온다).
JSON 은 { format, subject_id, unit_path(문자열 또는 배열), track, title, status, body_md, check_questions: [문항 JSON…] }.

## ${formats.summary} (kind=summary)
과목(트랙) 하나의 요약 전체가 문서 한 편이다. 다시 보내면 통째로 덮어쓴다.
\`\`\`
---
format: ${formats.summary}     (선택)
subject_id: <과목 uuid>        (선택)
track: 초급                     (선택)
status: published              (선택)
---
# 결론
과목 전체 결론 (여러 줄 가능)
## 3장 > 2절
- ★ 키워드 — 짧은 설명
  > 원문: 키워드 바로 아래에 붙이는 원문 인용
### 마무리
이 단원의 한두 줄 마무리
# 마무리
과목 전체 마무리 (선택)
\`\`\`
'## ' 줄은 단원 경로이고 ★ 는 중요 표시이다. 키워드와 설명은 ' — ' 로 가른다.
JSON 은 { format, subject_id, track, status, conclusion, wrap_up, units: [{ unit_path, keywords: [{ term, desc, star, source }], wrap_up }] }.

## 내보내기
export_content(kind, subject_id, format=md|json) 의 items[].content 는 위 형식 그대로라, 고친 뒤 import_content 의 documents 에 다시 넣을 수 있다. 본문만 나오며 풀이 기록은 없다.
`;
}
