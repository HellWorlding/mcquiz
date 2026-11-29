/** 외부 AI(MCP) 가 문항을 만들 때 지켜야 할 JSON 형식과 규칙 */
export const AUTHORING_GUIDE = `# mcquiz 출제 형식 안내

문항은 JSON 배열로 만든다. 한 파일(또는 import_questions 한 번)에 한 소단원이 보통이다.

각 문항:
{
  "subject": "<과목 이름, list_subjects 의 name 그대로>",
  "unit_path": ["<대단원>", "<소단원>"],   // 기존 단원이면 list_units 의 path 와 글자까지 같게. 새 소단원은 마지막 요소만 새 이름
  "no": 1,                                   // 1부터 순서대로
  "prompt": "<질문. 코드가 있으면 줄바꿈 포함 가능>",
  "topic": "<세부 주제 한 구절>",
  "difficulty": "easy" | "medium" | "hard" | "very_hard",
  "trap_types": ["scope_change", ...],       // 선택. 오답 선지에 쓴 함정 유형
  "correct_choice": 1..4(또는 5),             // 선지 ord
  "explanation": "<해설. 선지 번호를 쓰지 말 것: 선지는 화면마다 섞인다. 선지 내용을 직접 인용해서 설명>",
  "hint": null | "<한 줄 힌트>",
  "source_quote": null | "<근거 원문 문장>",
  "source_page": null | 123,
  "needs_review": false | true,              // 선택. 정답이 공식 정답이 아닐 수 있으면 true (풀이 화면에 "검토 필요" 표시). 기본 false
  "format": "markdown" | "plain",            // 선택. 본문(질문·선지·해설) 표기. 기본 markdown. 마크다운으로 그리면 안 되는 글이면 plain
  "choices": [ { "ord": 1, "text": "..." }, { "ord": 2, "text": "..." }, { "ord": 3, "text": "..." }, { "ord": 4, "text": "..." } ]
}

규칙:
- 선지는 4개(또는 5개) 모두 같은 형식·비슷한 길이. 정답 번호는 1~4 에 고르게.
- 해설·선지 어디에도 "1번", "③" 같은 번호 참조를 쓰지 않는다 (섞이면 틀린 말이 된다).
- 같은 과목에 이미 있는 문항(search_questions 로 확인)과 질문문이 같거나 거의 같으면 내지 않는다. 같은 개념은 다른 각도(정의·비교·적용·계산)로.
- 난이도 분포는 요청이 없으면 하 1/3, 중 1/3, 상 1/3.
- 넣기 전 import_questions 를 mode="check" 로 먼저 불러 형식·중복을 확인하고, 문제 없으면 mode="commit".
- import_questions 는 한 번에 100문항까지. 더 많으면 100문항 이하로 나눠 check → commit 을 반복한다.

## 본문 표기 (prompt · choices[].text · explanation · hint)

본문은 GFM 마크다운으로 그려진다 (format 을 "plain" 으로 주면 글자 그대로). JSON 문자열 안에서는 줄바꿈을 \\n, 백슬래시를 \\\\ 로 쓴다.

- 굵게 \`**핵심**\`, 기울임 \`*용어*\`, 목록 \`- 항목\` / \`1. 항목\`. 줄바꿈은 그대로 줄바꿈으로 보인다.
- 표: 머리 줄 바로 다음 줄에 구분선 \`|---|---|\` 를 반드시 넣는다.
  \`\`\`
  | 학번 | 이름 |
  |---|---|
  | 1 | 김 |
  \`\`\`
- 코드: 언어를 붙인 울타리 (\`\`\`sql, \`\`\`python …). 열었으면 반드시 닫는다.
  \`\`\`\`
  \`\`\`sql
  SELECT name FROM emp WHERE dept = 'A';
  \`\`\`
  \`\`\`\`
- 수식: \`$$…$$\` 로만 감싼다 (문장 속 인라인도 \`$$x^2$$\`). 단일 \`$\` 는 수식이 아니다 (\`$200\` 은 글자 그대로).
  행렬 예: \`$$A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$\`
- 그래프·흐름도: \`\`\`mermaid 블록. 예 (선행 그래프):
  \`\`\`\`
  \`\`\`mermaid
  graph LR
    A[요구 분석] --> B[설계]
    B --> C[구현]
    A --> D[테스트 계획]
    C --> E[통합 테스트]
    D --> E
  \`\`\`
  \`\`\`\`
- raw HTML(\`<b>\`, \`<table>\`, \`<br>\` 등)은 그려지지 않고 글자 그대로 보인다. 표·굵게·줄바꿈은 마크다운으로 쓴다.
- \`*\` · \`_\` · \`#\` 를 글자로 쓰려면 앞에 \`\\\` 를 붙인다: \`2 \\* 3\`, \`\\# 주석\` (JSON 문자열 안에서는 \`"2 \\\\* 3"\`). 코드 울타리·\`인라인 코드\` 안에서는 이스케이프하지 않는다.
- import_questions(mode="check") 는 닫히지 않은 \`\`\` · 짝 안 맞는 \`$$\` · 구분선 없는 표 · 한 문단에 홀수 개인 \`*\` · 줄 머리 \`#\` 를 "마크다운" 경고로 알려 준다 (저장은 막지 않는다).

예시 문항 (표 + 코드 + 수식):

\`\`\`json
{
  "subject": "<과목 이름>",
  "unit_path": ["관계 데이터 모델", "관계 대수"],
  "no": 1,
  "prompt": "다음 릴레이션 **EMP** 에 아래 질의를 실행한 결과 행 수는?\\n\\n| eno | dept |\\n|---|---|\\n| 1 | A |\\n| 2 | B |\\n| 3 | A |\\n\\n\`\`\`sql\\nSELECT * FROM EMP WHERE dept = 'A';\\n\`\`\`",
  "topic": "선택 연산",
  "difficulty": "easy",
  "correct_choice": 2,
  "explanation": "dept 가 'A' 인 행은 eno 1, 3 두 개다. 선택 연산 $$\\\\sigma_{dept='A'}(EMP)$$ 와 같다.",
  "format": "markdown",
  "choices": [ { "ord": 1, "text": "1" }, { "ord": 2, "text": "2" }, { "ord": 3, "text": "3" }, { "ord": 4, "text": "0" } ]
}
\`\`\`
`;
