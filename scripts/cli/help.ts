/** help — 명령 목록과 새 과목을 세우는 순서 */

export const HELP = `mcquiz CLI  (service role · .env.local 을 읽는다 · 운영 DB 를 가리키면 그대로 반영된다)

  npm run cli -- <그룹> <명령> [인자] [--옵션]

과목 (subject)
  subject create "<과목>" [public|restricted]      과목 만들기 (이미 있으면 그대로 두고 알려 준다)
  subject visibility "<과목>" public|restricted    공개/제한 바꾸기
  subject exam-only "<과목>" [--off]               모의고사 전용 켬/끔 (켜면 회차로만 응시, 일반 퀴즈 거부)
  subject category list                            대분류와 그 안의 과목 보기 (대분류 없는 과목은 화면에서 "기타")
  subject category create "<대분류>"               대분류 만들기 (이미 있으면 그대로 두고 알려 준다)
  subject category rename "<대분류>" "<새 이름>"   대분류 이름 바꾸기
  subject category delete "<대분류>"               대분류 지우기 (과목은 지워지지 않고 대분류 없음이 된다)
  subject category assign "<과목>" "<대분류>"      과목을 대분류에 배정 (--none 은 대분류 없음으로)
  subject short-name "<과목>" "<짧은 이름>"        화면용 짧은 이름 (--clear 는 지우기 → 과목 이름을 쓴다)
  subject grant "<과목>" <이메일>                  제한 과목 멤버 부여 (가입한 계정만)
  subject revoke "<과목>" <이메일>                 멤버 회수
  subject admin <이메일> [--off]                   관리자 플래그 켬/끔

자료 (sources, Knowledge)
  sources add "<과목>" <폴더> [--kind script|note|book|doc|other] [--parent <단원id>] [--no-embed]
                                                   폴더의 txt/md/pdf/html 을 자료로 등록. 목차 파일(목차·toc)이 있으면 먼저 단원을 만든다
  sources embed "<과목>" [--force] [--dry]         임베딩이 없는 조각 채우기 (--dry 는 개수·비용만)
  sources file "<과목>" <PDF> [--split] [--offset N] [--name book] [--title "제목"]
                                                   교재 PDF. --split 은 책 자료의 쪽 범위대로 단원별로 잘라 올리고 통째 파일은 지운다

문항 (questions, Catalog)
  questions add "<과목>" <파일|폴더...> [--set "<세트 이름>"] [--answers <정답파일>] [--no-ai] [--check]
                                                   JSON(v1/v2)·문항 마크다운 문서(.md, - [x] 선지)·텍스트·PDF 문항 반입. 파일 하나 = 세트 하나. 같은 단원·질문은 덮어쓴다
                                                   --check 는 저장하지 않고 검사만 (문항 수·정답 없음·단원 미배정·분류 신뢰도 낮음·경고). 먼저 --check 로 보고 저장
  questions audit "<과목>"|--all [--fix-sql <파일>] [--kind broken|lint|code_unfenced] [--limit N]
                                                   본문 마크다운 점검 (깨짐·경고·울타리 없는 코드). 바꾸지 않음. --fix-sql 은 깨짐 문항 format='plain' UPDATE 파일

단원 (units)
  units priority "<과목>" <1~5> "<단원번호,…>"     시작 화면 단원 옆 "n순위" 배지
  units priority "<과목>" clear                    순위 모두 지우기
  units priority "<과목>"                          현재 순위 보기

주소 키워드 (slugs, 대분류 > 과목 > 단원 > 레슨의 영어 주소)
  slugs export [--missing] [--out <경로>]         id·종류·이름·부모·지금 키워드·제안(slug) JSON → content/slugs/ (제한 과목 이름이 들어 있어 git 제외)
                                                   개인 과목과 그 단원·레슨은 빠진다 (키워드는 자동으로 my-…)
  slugs apply <파일.json> [--check]                파일의 slug 를 적힌 id 에만 넣는다. --check 는 형식·겹침·예약어(대분류 etc·단원 lesson)·개수만 보고 쓰지 않는다
                                                   파일 모양: { "categories":[{"id","slug"}], "subjects":[…], "units":[…], "lessons":[…] } (export 결과를 고쳐 쓴다)
                                                   DB 함수 두 번(대분류·과목·단원 → 레슨)이 각각 한 트랜잭션. 레슨에서 실패하면 앞의 것은 남는다 → 같은 파일로 다시 apply (안전)
  slugs fill [--check]                             키워드가 빈 행(개인 과목·그 단원·레슨 포함)을 규칙대로 채운다. 순서: apply(승인 값) → fill(나머지)
                                                   반입이 없는 한가한 때 돌린다(범위별 잠금을 끝까지 쥔다). 채운 레슨의 updated_at 이 실행 시각으로 바뀐다

학습 (learning)
  learning export <이메일> "<과목>" [--top N] [--out <경로>]
                                                   학습 요약 Markdown → content/exports/ (출제 분석용, 이메일은 넣지 않는다)

방문 통계 (GA4, 읽기만 · GA4_PROPERTY_ID · GA_SERVICE_ACCOUNT_FILE 필요)
  analytics summary [--days N]                     최근 N일(기본 7) 방문자·세션·페이지뷰, 날짜별
  analytics pages [--days N] [--top N]             많이 본 경로 (기본 상위 20)
  analytics audience [--days N]                    기기 구분별(me·near·public) 방문자·페이지뷰

점검
  doctor                                           .env.local 키, Supabase 연결·스키마 노출, 관리자 프로필, OpenAI 키, 임베딩 상태 (읽기만)
  mcp smoke [--url <MCP 주소>] [--import <subject_id>]
                                                   배포 뒤 MCP 스모크: 테스트 계정(MCP_SMOKE_EMAIL/PASSWORD)으로 initialize → tools/list(15개)
                                                   → list_subjects(server_version·tool_count) → (--import) SQL 본문 2문항 import_questions check. 쓰기 없음
  help

새 과목을 세우는 순서
  1. npm run cli -- doctor                                        연결·키 확인
  2. npm run cli -- subject create "<과목>" restricted           과목 (공개면 public)
  3. npm run cli -- subject grant "<과목>" <이메일>              제한 과목이면 볼 사람 추가
  4. npm run cli -- sources add "<과목>" content/<폴더>          목차 → 단원, 스크립트·책 → 자료·조각·임베딩
  5. npm run cli -- questions add "<과목>" content/<문항 폴더>   문항 반입 (단원은 자동 분류, 정답 없는 문항은 /admin/sets 에서 검토)
  6. npm run cli -- units priority "<과목>" 1 "1,3,5"            (선택) 우선 단원 배지
  7. npm run cli -- sources file "<과목>" <교재.pdf> --split      (선택) "원문 보기" 교재 PDF

주의
  - 과목 이름은 글자까지 정확히 같아야 한다 (docs/glossary.md 의 이름 규칙).
  - --no-ai 를 주면 OpenAI 파싱·단원 분류를 끈다. OPENAI_API_KEY 가 없으면 자동으로 꺼진다.
  - 모든 명령은 실패하면 종료 코드 1 과 원인 한 줄을 낸다.
`;

export async function run(): Promise<void> {
  console.log(HELP);
}
