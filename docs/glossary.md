# 용어사전 (Ubiquitous Language)

확정일 2026-11-29. 한국어 UI 용어와 코드 이름의 대응표. 새 이름을 만들 때는 이 표를 먼저 보고, 없는 말이면 여기에 추가한 뒤 쓴다.

원칙
- 한국어 UI 용어 1개 = 영어 코드 이름 1개. 테이블·타입·함수·MCP 도구·파일 형식 모두 같은 영어를 쓴다.
- 컨텍스트마다 같은 단어가 다른 뜻이면 **컨텍스트 접두어**로 구분한다 (예: Catalog 의 Question 과 Learning 의 QuestionStat).
- 결정 이력은 9장에 둔다. 표의 "지금 코드" 열은 전환 전 이름이며, 전환이 끝나면 지운다.

## 1. 공통 (Shared Kernel)

| 한국어 | 영어 | 뜻 | 지금 코드 | 비고 |
|---|---|---|---|---|
| 과목 | Subject | 문항·자료가 속하는 최상위 단위 | subjects, UI "주제" | UI 라벨 "주제" → "과목" |
| 단원 | Unit | 과목 안의 계층 목차(트리) | units | |
| 대단원 | TopUnit (parent_id null) | 트리 최상위 단원 | group, top_level | 코드 통일 |
| 문항 | Question | 객관식 한 개 | questions, UI "문항/문제" 혼용 | UI 라벨 "문제" → "문항" ("저장된 문항", "문항 신고") |
| 본문 형식 | QuestionFormat | 질문문·선지·해설을 어떻게 그릴지 — `markdown`(GFM 표·코드 울타리·`$$수식$$`·mermaid, 기본) / `plain`(글자 그대로) | questions.format | 반입 JSON 선택 필드 `format`, 점검 `questions audit` |
| 문항 마크다운 문서 | QuestionDoc | 문항 묶음을 사람·AI 가 쓰고 읽는 마크다운 문서. `# 과목` / `## 단원` / `### 번호.` / 질문문 / 체크박스 선지(`- [x]` 정답) / 해설 / `n)` 선지 해설 / `> 메타:` 줄. 반입(MCP `markdown`, 파일)과 내보내기(저장함·`list_questions`)가 같은 형식 | parseQuestionDoc, toQuestionDoc | 왕복 불변식 R1 |
| 풀이 기록 절 | RecordSection | 내보낸 문서 끝의 `## 풀이 기록` 이후. 내 풀이·메모·단원표. 재반입 때 무시 | QUESTION_DOC_RECORD_HEADING | |
| 선지 | Choice | 문항의 보기 4~5개 | choices | |
| 정답 | CorrectChoice | 정답인 선지. 선지마다 정답 표시를 둔다(복수 정답 가능, 선지 2~10개) | choices.is_correct (옛 correct_choice 는 정답이 하나일 때만 그 ord, 아니면 null — 조각 12 에서 제거) | |
| 정답 수 | AnswerCount | 문항의 정답 선지 개수. 응시 중에도 보여 준다(어느 선지인지는 숨김) | answerCount, 반입 `정답수`·answer_count | |
| 해설 | Explanation | 문항·선지 해설 | explanation | |
| 힌트 | Hint | | hint | |
| 공개 / 제한 | public / restricted | 과목 가시성 | visibility | |
| 관리자 | Admin | | is_admin | |
| 멤버 | Member | 제한 과목을 볼 수 있는 사용자 | subject_members, UI "권한" | UI 를 "멤버"로 |
| 비밀번호 설정 | SetPassword | 로그인한 상태에서 새 비밀번호를 정함 (계정 화면) | setPasswordAction | |
| 비밀번호 재설정 | PasswordReset | 잊은 비밀번호를 이메일 링크로 다시 정함 (로그인 화면 → 메일 → 계정 화면) | resetPasswordAction | 링크는 `/auth/callback?next=/account?reset=1` |
| 이메일 로그인 링크 | MagicLink | 비밀번호 없이 이메일 링크로 로그인 | magicLinkAction, UI "비밀번호 없이 이메일로 로그인" | |
| 아이디 | (Email) | 별도 아이디 없음 — 가입 이메일이 아이디 | auth.id_hint | 아이디 찾기 기능 없음(안내 문구로 대신) |

## 2. Catalog (교재) — 과목·단원·문항·묶음·반입

| 한국어 | 영어 | 뜻 | 지금 코드 | 비고 |
|---|---|---|---|---|
| 세트 | QuestionSet | 한 번에 반입된 문항 묶음 (출처 단위, 불변) | question_sets | |
| 묶음 | Collection | 사용자가 고른 문항 모음 (공용/개인) | collections, collection_items | |
| 공용 / 개인 | shared / private | 묶음 범위 | scope | |
| 반입 | Import | 파일·JSON·MCP 로 문항을 넣는 행위 | import, upload 혼용 | 문항은 반입 Import, 자료는 등록 Register(Knowledge) |
| 미리보기 | ImportPreview | 반입 전 파싱 결과 | PreviewQuestion | |
| 단원 분류 | UnitClassification | 반입 문항을 단원에 배정 | classify, unit_confidence | |
| 검토 필요 | NeedsReview | 반입 후 사람이 봐야 하는 문항. 정답이 있으면 채점은 된다 | needs_review | 반입 JSON `needs_review`, 문서 메타 `검토필요`. 정답 없으면 자동 true |
| 봉투 반입 | ImportEnvelope | 반입 쓰기를 base64 봉투 하나로 묶어 DB 함수 한 번(한 트랜잭션)으로 저장 (D-020) | encodeEnvelope, catalog.apply_import | 덮어쓰기는 보낸 열만 바꾼다 (D-023a) |
| 주제어 | Topic | 문항 메타 | topic | |
| 난이도 | Difficulty | easy/medium/hard/very_hard | difficulty | |
| 함정 유형 | TrapType | 문항 메타 | trap_types | |
| 태그 | Tag | | tags | |
| 배점 | Points | | points | |
| 근거 인용 | SourceQuote / SourcePage | 문항이 가리키는 자료 문장·쪽 | source_quote, source_page | Knowledge 와의 연결고리. 이름 유지 |
| 순위 | Priority | 시작 화면 단원 배지 1~5 | priority | |
| 문항 수 | QuestionCount | 단원·묶음별 개수 | question_counts_by_unit | |
| 학습 모드 | LearningMode (`roadmap` `summary` `practice` `exam`) | 첫 화면 2x2 에서 고르는 네 가지: 학습 로드맵·키워드 요약·문제 풀기·모의고사 | LEARNING_MODES | D-049. 로드맵·요약은 내용이 생기기 전까지 "준비 중" |
| 대분류 | Category | 과목을 묶는 갈래. 권한 칸이 없고, 읽을 수 있는 과목이 든 대분류만 보인다 | catalog.categories, subjects.category_id | D-049. 배정은 관리자 화면·CLI 로만(시드에 넣지 않는다). 대분류 없는 과목은 화면에서 "기타" |
| 주소 키워드 | Slug | 대분류 > 과목 > 단원 > 레슨 주소에 쓰는 영어 키워드. 대분류·과목은 전체, 단원은 같은 부모, 레슨은 같은 단원 안에서 고유. 바꾸면 옛 값은 옛 키워드 기록으로 넘긴다 | categories·subjects·units.slug, curriculum.lessons.slug, catalog.slug_history, slugBase | 새 항목은 DB 트리거가 기본값을 만든다. 지금 있는 것은 CLI `slugs apply` 로 넣는다(값은 저장소에 두지 않는다) |
| 키워드 주소 | Address | 학습 화면 주소 `/learn/<모드>/<대분류 키워드 \| etc>/<과목 키워드>[/<단원 키워드>…][/lesson/<레슨 키워드>]`. 칸(segment)마다 키워드, 키워드가 빈 항목은 id. 개인 과목·대분류 없는 과목은 etc. 옛 id 주소·옛 키워드는 지금 주소로 308 | SubjectAddress, subjectHref, unitSegments, resolveSubjectPath, lessonHref, catalog.guest_subject_address | 풀이 세션(/quiz)은 uuid 그대로 |
| 경로 한 줄 | Breadcrumb (`crumbs.*`) | 학습 화면(과목·단원·레슨) 위의 `대분류 › 과목 › 단원 › …` 한 줄. 대분류·과목 칸은 같은 모드의 키워드 주소 링크, 단원 칸은 이름만, 마지막 칸은 지금 화면(링크 아님) | buildCrumbs, Crumbs, SubjectCrumbs, loadCategoryName | 주소 3/4. 대분류 화면에는 없다. 폰에서 넘치면 앞 칸이 말줄임 |
| 중분류 | = 과목 Subject | 대분류 아래의 과목. 새 이름을 만들지 않는다 | subjects | 화면에는 짧은 이름을 쓴다 |
| 소분류 | = 단원 Unit | 과목 아래의 단원 트리 그대로 | units | |
| 짧은 이름 | ShortName | 화면(카드·이어서 줄)에 쓰는 과목의 짧은 이름. 없으면 과목 이름 | subjects.short_name, subjectLabel | 40자까지 |
| 모드 읽기 모델 | ModeOverview | 모드별로 보이는 대분류·과목·내용 수를 한 번에 주는 조회. 문제 풀기는 모의고사 전용이 아닌 과목(문항 수), 모의고사는 세트가 있는 과목(세트 수), 학습 로드맵은 게시 레슨이 있는 과목(게시 레슨 수), 키워드 요약은 게시 요약이 있는 과목(게시 요약 수) | catalog.mode_overview, guest_mode_overview(게스트: 공개 과목만) | 개인 과목은 원 과목의 대분류를 따른다 |
| 개념 확인 문항 | CheckQuestion (`questions.kind = 'check'`) | 레슨 끝에 푸는 쉬운 문항. 세트에 속하지 않고(set_id 없음) 레슨에 붙는다(lesson_id). 보통 문항은 `kind = 'normal'` | catalog.questions.kind, lesson_id | D-049. 회독·단원 문항 수·진행률·안 푼 문항·모의고사에서는 빠지고, 통계·저장함에는 들어간다. 문제 풀기에는 "개념 확인 포함" 거름망(includeCheck)으로만. 문항 반입으로는 생기지 않는다 |

## 3. Learning (학습) — 풀이·회독·저장함·메모

| 한국어 | 영어 | 뜻 | 지금 코드 | 비고 |
|---|---|---|---|---|
| 풀이 | Attempt | 문항 하나에 대한 한 번의 응답 | attempts | |
| 고른 선지 | SelectedChoices | 풀이에서 고른 선지 ord 들. 정답 집합과 같아야 맞음 | attempt_choices(attempt_id, ord) (옛 selected_ord 는 하나일 때만) | |
| 정답/오답 | correct / wrong | | is_correct | |
| 헷갈림 | Confused | 풀이 때 표시한 불확실 | attempts.confused | |
| 최근 헷갈림 | ConfusedAfter | 마지막 풀이 이후에도 헷갈림 상태 | confused_after | 뜻이 다르므로 이름 유지 |
| 소요 시간 | ElapsedSec | 문항당 초 | elapsed_sec | |
| 퀴즈 | Quiz | 한 번에 푸는 문항 열 (범위 + 순서) | resolveQuiz | |
| 범위 | QuizScope | 무엇을 풀지: set / units / collection / subject / ids | QuestionScope | Learning 소유 |
| 필터 | LearningFilter | 풀이 기록 기준 선택: wrong / repeat / confused / saved / weak / unsolved | QuizParams.mode, MCP filter | 범위(무엇)와 필터(기록 기준)를 분리 |
| 진행 중인 퀴즈 | QuizSession | 이어서 풀기 위한 진행 상태 | quiz_sessions, UI "이어서 풀기" | UI 에 "세션"이라는 말은 쓰지 않는다 |
| 보내지 못한 풀이 기록 | UnsentAttempt | 답 기록 요청이 실패해 화면에 남은 풀이. 진행 스냅샷(unsent)에 함께 적고 다음 기록·저장·온라인 복귀·화면 다시 보이기 때 다시 보낸다. 실패한 기록만 새로고침 뒤 다시 보낸다(응답 전 기록은 남기지 않는다). 입력·대상 오류는 버리고, 그 밖은 화면당 5회까지. 요청마다 화면이 만든 기록 키(key)로 같은 기록을 동시에 두 번 보내지 않는다. 다시 보낸 기록의 시각(created_at)은 처음 고른 시각이 아니라 보낸 시각이다 | domain/unsent-attempts.ts, ui/attempt-sender.ts | 서버 멱등은 없다 |
| 진행 스냅샷 | QuizSnapshot | 탭 세션 저장소에 남기는 풀이 진행(위치·답·시간·빼기·결과 화면·선지 seed). 문항 목록 해시가 같을 때만 복원 (D-021) | snapshot.ts | 서버의 QuizSession 보다 우선 |
| 뽑기 시드 | QuizSeed | 퀴즈 주소의 `seed=` 값. 뽑기·순서·선지 섞기를 정해 재로드해도 같은 세트 (D-026) | parseSeed, URL `seed` | 시작 화면·저장함 링크는 seed 없이 → 새 세트 |
| 회독 | Round | 같은 문항을 k번째 푼 것. k회독 점수 = k번째 풀이들의 정답률 | my_unit_round_scores(round_no) | **`my_unit_rounds` 는 Round 가 아니라 AttemptCount 집계** → 이름 바꿀 것 |
| 저장함 | SavedBox | 틀림·헷갈림·직접 저장 문항을 모아 보는 화면·개념 | /weak, WeakView, weak | 라우트 `/saved`. weak 는 WeakSpot(필터)에만 쓴다 |
| 문제지 | Worksheet | 고른 단원(비우면 과목 전체)의 일반 문항을 인쇄용으로 펼친 화면. 문제만 / 문제 + 정답표 / 문제 + 정답·해설 (정답 부분은 새 쪽부터), 상한 300문항 | /learn/practice/[id]/print, WorksheetSheet, buildWorksheet | D-052. 개념 확인 문항 제외, 선지는 저장된 순서 그대로. 브라우저 "PDF로 저장" |
| 직접 저장 | Saved (mark) | 사용자가 저장 버튼으로 표시 | question_marks.kind=saved | |
| 저장함에서 빼기 | Dismissed (mark) | 저장함 목록에서 숨김 (기록은 유지) | question_marks.kind=dismissed | "빼기"의 영어는 Dismiss 유지 |
| 약점 | WeakSpot | 저장함의 합집합 필터(틀림∪헷갈림∪직접 저장) | weak 필터, buildWeakMix | 저장함(SavedBox)과 약점(WeakSpot)을 구분해서 쓸 것 |
| 약점 섞어 풀기 | WeakMix | 약점에서 n개 뽑은 퀴즈 | weakmix | |
| 2회 이상 틀림 | RepeatWrong | wrong_count ≥ 2 | repeat | |
| 안 푼 문항 | Unsolved | 풀이 기록 없음 | unseen, unsolved 혼용 | 코드 통일: Unsolved |
| 문항 통계 | QuestionStat | 사용자×문항 집계 | my_question_stats | |
| 단원 진도 | UnitProgress | 세션별 단원 커버리지 | my_unit_progress | |
| 메모 | Note | 문항별 사용자 메모 | question_notes, UI "메모", 페이지 "필기" | UI "필기" → "메모" |
| 내보내기 | Export (SavedExport, LearningSummary) | 저장함·학습 기록 파일 | exportSavedAction, export:learning, get_learning_summary | 세 구현을 하나로 |
| 모의고사 | MockExam | 제한 시간 + 정답 비공개 + 제출 뒤 채점하는 풀이 방식 | /exam, domain/mock-exam.ts | Quiz 와 구분 (D-031) |
| 모의고사 전용 과목 | ExamOnlySubject (`subjects.exam_only`) | 첫 화면에 회차(세트)만 보이고 일반 퀴즈는 서버가 거부하는 과목. 관리자는 예외. 켜기는 CLI `subject exam-only` | catalog Subject.examOnly, learning quiz.ts EXAM_ONLY_ERROR | D-032 |
| 시험지 | ExamPaper | 모의고사의 문항 목록. 종류 `fixed`(고정: 세트 그대로) / `drawn`(추출: 조건으로 뽑음) | exam_sittings.paper_kind, question_ids | 세트(QuestionSet)는 반입 단위로 유지. 1차는 `fixed` 만 |
| 응시 | ExamSitting | 사용자가 시험지를 한 번 푸는 것(시작~제출) | exam_sittings, exam_start | Attempt(풀이)·QuizSession 과 다른 말. 이어서 풀기 목록에 안 나온다 |
| 답안 | ExamAnswer | 응시 중 문항별 고른 선지(여러 개) | exam_answers, exam_answer_choices, exam_answer | SelectedChoices 와 같은 ord 를 쓴다 |
| 답안지(OMR) | OmrPanel | 번호×선지 버블 패널(UI 용어) | ExamRunner | UI 라벨 "답안지" |
| 시험 시간 | TimeLimit (duration_sec) | 응시 제한 시간 | exam_sittings.duration_sec | 소요 시간(ElapsedSec)과 구분. 5~180분, 5분 단위 |
| 마감 시각 | Deadline | started_at + 시험 시간(서버 시각) | deadlineOf | |
| 제출 / 시간 초과 제출 | Submit / TimeoutSubmit | 응시 종료. 사유 `manual`/`timeout` | exam_submit, submit_reason | 제출은 1회. 마감 지난 미제출은 읽을 때 `timeout` 확정 |
| 응시 결과 | ExamResult | 점수·오답·단원별 정답률 | /exam/[id]/result | 1차 결과 화면에서 단원별 정답률은 뺀다 |

## 4. Knowledge (지식) — 자료·조각·검색·근거·챗봇

| 한국어 | 영어 | 뜻 | 지금 코드 | 비고 |
|---|---|---|---|---|
| 자료 | Source | 올린 문서 한 편 (스크립트·노트·책·문서) | sources | |
| 자료 종류 | SourceKind | script / note / book / doc / other | kind | doc = 웹 문서·마크다운 (추가) |
| 출처 주소 | SourceUrl | 웹 자료 원 위치 | sources.url | |
| 조각 | Chunk | 검색·인용 단위 | source_chunks | |
| 제목 경로 | Heading | 조각이 속한 마크다운 제목 경로 | heading | |
| 임베딩 | Embedding | 조각 벡터 | embedding, embedding_model | |
| 검색 | SourceSearch (hybrid / keyword) | 질의 → 조각 순위 | findEvidence, match_chunks, search_chunks | 함수 이름이 Evidence 인데 하는 일은 검색 |
| 근거 | Evidence | 특정 문항에 대해 찾은 조각 (검색 결과 + 문항 맥락) | EvidenceHit, 근거 패널 | Evidence = "문항 → 자료" 용례로 한정 |
| 원문 보기 | SourceReader | 자료를 조각 순서로 읽는 화면 | /sources/[id] | |
| 교재 파일 | SubjectFile | 쪽 범위가 있는 PDF 원본 | subject_files | 2단계에서 Source 의 첨부 파일로 통합 |
| 자료 등록 | RegisterSource | 파일 → 자료+조각+임베딩 | uploadSourcesAction, importSourceFile | "업로드"는 전송 행위, 결과는 "등록" |
| 대화 기록 | ChatLog | 챗봇 대화 1건 (역사, 사용자가 지울 수 있음) | knowledge.chat_logs | 2026-12-05 부터 한도 계산에 쓰지 않음 |
| 사용량 기록 | AiUsage | AI 질문 1회당 1건 남는 지울 수 없는 기록. 한도는 이것을 센다 | knowledge.ai_usage, ai_usage_consume_counted() | 사용자는 읽기만, 쓰기는 함수로만 (D-035) |
| AI 모드 | AiMode grounded / open | 자료 있으면 자료 기반, 없으면 자유 | mode.ts | |
| AI 한도 | AiQuota | 12시간 창 사용 횟수 (사용량 기록 기준) | quota.ts, profiles.ai_limit, ai_usage | |
| 답변 스트리밍 | ChatStream | 챗봇 답이 글자 단위로 이어서 도착하는 것. 끊겨도 받은 데까지 대화 기록 1건 | chatStream, POST /api/chat(ndjson), ui/chat-stream.ts | 스트림을 못 쓰면 chatAction 대체 경로 |

## 5. Community (게시판)

| 한국어 | 영어 | 뜻 | 지금 코드 |
|---|---|---|---|
| 게시글 | Post (kind: bug/idea/praise/other, status: open/progress/done) | | board_posts |
| 관리자 답글 | AdminReply | | admin_reply |
| 문항 신고 | QuestionReport (kind: answer/ambiguous/typo/other, status: open/done) | | question_reports |

## 6. Integration (연결)

| 한국어 | 영어 | 뜻 | 지금 코드 |
|---|---|---|---|
| 커넥터 | McpConnector | 외부 AI 가 붙는 MCP 서버 | /api/mcp |
| 도구 | Tool | MCP 도구 | registerTools |
| 동의 | OAuthConsent | 커넥터 허용 화면 | /oauth/consent |
| 반입 형식 | ImportFormat | JSON 문항 형식 또는 문항 마크다운 문서(QuestionDoc). MCP `import_questions` 는 `questions`(JSON) 또는 `markdown` + `subject_id`, 1회 100문항 | parse-json, question-doc, get_authoring_guide |
| 내보내기 형식 | SavedExportFormat | JSON, 또는 마크다운(QuestionDoc + `## 풀이 기록` 절) | export.ts |
| 서버 버전 | ServerVersion | MCP 서버 버전. 응답·동작·지금 규칙이 바뀔 때마다 올린다. 모든 도구 응답 끝 줄(`tool_surface: … · server_version: …`)과 `list_subjects` 의 `server_version` 으로 알린다 | SERVER_VERSION (2.11.0), SERVER_VERSION_LINE |
| 도구 판 | ToolSurface (`tool_surface`) | 클라이언트가 캐시하는 것(도구 이름·입력 스키마·annotations·도구 설명·서버 안내)의 판. 이것이 바뀔 때만 올리며, 그때만 도구 목록 새로고침(안 되면 커넥터 재추가)이 필요하다. 모든 도구 설명 끝에 `(도구 판 2.11.0)` 으로 붙고, 응답 끝 줄·`list_subjects` 의 `tool_surface` 와 다르거나 없으면 도구 목록이 낡은 것이다 | TOOL_SURFACE, TOOL_VERSION_TAG |
| 지금 규칙 | ServerRules (`rules`) | 바뀔 수 있는 MCP 정책(기본값·한도·권한·순서·링크 규칙) 목록, 한 줄에 하나. 도구 설명·서버 안내에는 쓰지 않고 `list_subjects`·`get_authoring_guide` 응답에 실어 항상 최신이며, 설명과 다르면 이것이 우선한다 (Q-37) | SERVER_RULES |
| 도구 힌트 | ToolHints | 도구 성격 표시. MCP ToolAnnotations 의 `readOnlyHint`·`destructiveHint`·`idempotentHint`·`openWorldHint`. 클라이언트가 읽기·쓰기를 가르는 데 쓰고, 권한 판단에는 쓰지 않는다(RLS) | ToolHints, READ_ONLY, WRITE |

## 6b. Authoring (출제) — 사용자 생성 (D-039, 2026-12-09)

사용자가 자기 문항을 만드는 컨텍스트. 관리자 대량 출제(PRD-authoring 1단계)와 같은 표·용어를 쓴다. "공개" 는 관리자 승인이 끝난 상태만 가리킨다.

| 한국어 | 영어 | 뜻 | 비고 |
|---|---|---|---|
| 변형 문항 | Variant | 원 문항의 개념·함정을 유지하되 문장·수치·선지를 바꿔 새로 만든 문항 | 원 문항 id 를 부모로 기록 |
| 개인 과목 | PersonalSubject (`visibility='personal'`) | 한 사용자만 읽는 과목. 가시성 값 하나 추가 | public/restricted 와 같은 축 |
| 개인 세트 | PersonalSet | 개인 과목 안의 세트. 생성 작업 1개에서 나온다 | QuestionSet 그대로 |
| 사용자 생성 작업 | UserJob | 사용자가 시작한 출제 작업. 종류 `variant` / `upload` | 1단계 AuthoringJob 과 같은 표 |
| 출제 지침 | AuthoringBrief | 업로드 생성 때 사용자가 고른 구조화 선택지 + 한 줄 자유 문장(≤200자) | 모델에는 데이터로만 전달 |
| 공개 요청 | PublishRequest | 개인 세트를 공개해 달라는 요청. 상태 대기 / 승인 / 반려 | 승인 시 공개 과목으로 복사 반입 |
| 비용 원장 | CostLedger (`authoring.cost_ledger`) | 작업당 예약(`reserved`) 행 하나(`admit_job` 이 기록, 단가 없음)와 단계별 확정(`final`) 행(금액·호출 시점 단가 스냅샷)을 남기는 삽입 전용 장부. 검증 단계처럼 한 단계에서 모델을 여러 번 부르면(해설 있는 문항은 검증 2회) 사용량을 합쳐 확정 행 하나로 남기므로, 확정 행 수는 모델 호출 수가 아니다 | 수정·삭제 불가 |
| 생성 한도 | AuthoringLimits | 월 금액 상한·하루 횟수 상한 같은 숫자 설정값을 묶은 것(기본값은 코드, 운영값은 `authoring.settings`) | 개인 한도·전체 차단기가 쓰는 설정값 묶음이며 둘 자체는 아니다. 확인은 DB 가 원자적으로 한다 |
| 개인 한도 | UserBudget | 회원 월 $3 · 하루 횟수 | 관리자 $30 |
| 전체 차단기 | GlobalBreaker | 전체 월 상한 도달 또는 멈춤 스위치로 사용자 생성 전체를 닫는 장치 | 설정 행 1개 |
| 멈춤 스위치 | StopSwitch (`settings.stop_switch`) | 관리자가 새 사용자 생성 작업 접수를 즉시 멈추는 긴급 정지 설정 | 현재 구현은 새 작업 접수만 차단. 진행 중 작업은 막지 않으며 단계 사이 중지는 예정. 전체 차단기가 닫히는 원인 중 하나 |
| 가리기 | Masking (`maskSensitive`) | 주민번호·전화·이메일·카드/계좌·키/토큰 꼴을 모델·저장 전에 표지로 바꾸는 일. 종류별 개수만 남긴다 (UG14) | 원문은 가린 구간만 바뀜 |

## 6c. Curriculum (교육과정) — 레슨·트랙·요약 (D-049, 2026-12-13)

줄글 교재와 빠른 복습용 요약. 스키마 `curriculum`. 학습자에게는 게시(published)된 것만 보이고, 관리자(관리 가능한 과목)와 개인 과목 주인은 초안(draft)도 보고 쓴다.

| 한국어 | 영어 | 뜻 | 비고 |
|---|---|---|---|
| 학습 로드맵 | Roadmap | 과목 하나의 레슨들을 지그재그 길 지도로 보여 주는 화면. 모드 이름은 `roadmap` | 게시 레슨이 하나라도 있는 과목만 모드 목록에 나온다 |
| 레슨 | Lesson (`curriculum.lessons`) | 단원 하나(트랙이 있으면 단원×트랙)당 한 편인 줄글 교재. 책처럼 쪽을 넘겨 읽는다 | 본문 `body_md` 200KB 까지. 상태 draft/published, 다시 넣으면 version 이 오른다 |
| 레슨 메타 | LessonMeta | 본문을 뺀 레슨 정보(id·단원·트랙·제목·상태·버전·고친 시각). 목록·지도는 이것만 읽는다 | LESSON_META_COLUMNS |
| 트랙 | Track (`curriculum.tracks`) | 같은 과목 안의 난이도 단계. 예: 초급·중급·심화·마스터 | 트랙이 없는 과목은 기본 트랙(track_id null) 하나로 본다 |
| 키워드 요약 | KeywordSummary (`curriculum.summaries`) | 결론, 단원별 키워드와 짧은 설명(★ 또는 ★★ = level 2), 원문 보기. 단원별 행(`unit_id`)과 과목 행(`unit_id` null)이 화면에서 합쳐진다. `import_content kind=keywords` 는 단원별 행에 쓴다, 한두 줄 마무리. 모드 이름은 `summary` | unit_id null 은 과목 전체 결론 |
| 게시 상태 | ContentStatus (`draft` `published`) | 레슨·요약이 학습자에게 보이는지 | RLS 가 거른다 |
| 콘텐츠 문서 | ContentDoc (`mcquiz-lesson v1` · `mcquiz-summary v1`) | 레슨·요약을 MD 또는 JSON 으로 반입·내보내기하는 문서 형식. 레슨 문서 한 편 = 레슨 한 편(+ 끝의 `## 개념 확인` 절), 요약 문서 한 편 = 과목(트랙) 요약 전체 | 한 편 200KB 까지. 그림은 조각 11 |
| 콘텐츠 반입 | ContentImport (`importContent`) | 콘텐츠 문서를 검사(check)만 하거나 저장(commit)하는 일. 단원 경로가 없으면 새 단원을 만들지 않고 실패한다 | 문항 반입(Import)과 구분. 관리자·개인 과목 주인만 |
| 재반입 | Reimport | 이미 있는 레슨(같은 단원×트랙)을 다시 넣는 것. 본문을 바꾸고 version 을 1 올린다. 개념 확인 문항은 풀이 기록이 있으면 지우지 않고 레슨에서만 뗀다 | version 은 재반입 때만 오른다 |
| 쪽 | Page | 레슨 본문을 읽는 단위. `## ` 제목마다, 또는 `<!-- page -->` 에서 나뉜다 | `lessonPages` |

## 7. API v2 이름 규칙

- use case 이름: `<context>.<동사><명사>` — `learning.recordAttempt`, `catalog.importQuestions`, `knowledge.searchSources`, `access.grantMember`
- 서버 액션은 use case 1:1 래퍼, 파일은 컨텍스트별 `ui/actions.ts` 하나
- MCP 도구: 명사는 용어사전 영어, 동사는 list/get/search/create/update/delete/import/export. `serverInfo.version = "2.0.0"`, 도구 설명에 v2 명시, v1 도구 이름은 당분간 별칭 유지
- DB 함수: `<context>_<이름>` 접두어 (`learning_question_stats`, `knowledge_match_chunks`)
- 파일 형식: 반입 JSON 에 `format: "mcquiz-questions", version: 2` 추가, 저장함 내보내기 `version: 2`

## 8. 결정 이력

2026-11-29 아래 11건을 제안값대로 확정.

| # | 질문 | 결정 |
|---|---|---|
| A | 주제 vs 과목 | **과목**(Subject). UI 라벨 "주제" → "과목" |
| B | 문항 vs 문제 | **문항**(Question). UI "저장된 문제", "문제 신고" → "저장된 문항", "문항 신고" |
| C | 세트 이름 | 유지 **세트**(QuestionSet). 뜻은 "반입 단위" |
| D | 반입/업로드/가져오기 | 문항 = **반입 Import**, 자료 = **등록 Register**. 스크립트도 `import:questions`, `register:sources` 로 |
| E | 퀴즈 범위 소유 | **Learning** 의 QuizScope + LearningFilter 로 분리 |
| F | 세션 | 코드 **QuizSession**, UI "진행 중인 퀴즈/이어서 풀기" 유지 |
| G | 저장함 영어 | **SavedBox**, 라우트 `/saved`, `weak` 는 WeakSpot(필터)로만 |
| H | 필기 vs 메모 | **메모**(Note) 로 통일 |
| I | 자료 종류에 doc 추가 | 추가 **doc**(웹 문서·마크다운) |
| J | subject_files 통합 | 2단계에서 Source 로 통합 (파일 첨부 필드). 1단계는 이름만 SubjectFile 유지 |
| K | ai_questions 이름 | **chat_logs** 로 변경 (마이그레이션) |
