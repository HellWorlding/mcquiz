-- 권한 보강 (기술 부채 B1: 4·18·19·20). 사용자 눈에 보이는 동작은 바꾸지 않는다.
-- 되돌리기: supabase/rollback/20261224205236_security_privilege_hardening_down.sql

-- 4. 개인 숨기기 표: 다른 learning 표처럼 비로그인(anon) 표 권한을 명시적으로 뺀다(정책은 이미 authenticated 한정).
--    비로그인 화면은 이 표를 읽지 않는다(learning/application/hidden.ts 가 게스트면 조회 없이 빈 값).
revoke all on learning.hidden_items from anon;

-- (조사) anon 표 권한이 남은 표는 catalog 의 7개뿐이다. subjects·units·question_sets·questions·choices 는
-- "anon read public" 정책으로 게스트 풀이가 읽는다. collections·collection_items 는 anon 정책이 없어 0행이지만,
-- 게스트 /quiz?collection= 경로가 세션 클라이언트(anon)로 조회하므로 회수하면 빈 결과가 오류로 바뀐다 → 그대로 둔다.

-- 18. 게시판 뷰는 정의자 권한을 유지한다: security_invoker 로 바꾸면 access.profiles 의 "본인·관리자만 읽기" 정책 때문에
--     일반 사용자에게 남의 글 작성자 이름(author)이 빈 문자열로 나온다. anon 에는 권한이 없다.
comment on view community.posts_view is
  '게시판 목록 읽기 모델. 의도적으로 정의자 권한(security_invoker 아님): 작성자 표시 이름(author)만 access.profiles 에서 가져와 '
  '일반 사용자도 남의 글 작성자를 보게 한다. 노출 칸은 posts 열과 author 뿐(표시 이름이 없으면 이메일 @ 앞부분, 전체 이메일 없음). anon 권한 없음, posts 는 authenticated 만 읽는다.';

-- 19. 게스트(비로그인) 모드용 정의자 함수: anon 실행은 의도다. 거름은 함수 안(공개 과목·게시 상태)에서 끝난다.
comment on function catalog.guest_mode_overview() is
  '게스트 모드 첫 화면 읽기 모델. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목의 대분류·과목 이름과 모드별 개수만 돌려준다. '
  'curriculum 표는 anon 권한이 없어 정의자로 읽는다. 로그인 사용자는 catalog.mode_overview 를 쓴다.';
comment on function curriculum.guest_summaries(uuid) is
  '게스트 모드 키워드 요약 읽기. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목의 게시(published) 요약만 돌려준다. '
  'curriculum.summaries 는 anon 표 권한이 없다.';

-- 20. 트리거 전용 정의자 함수는 RPC 로 부를 수 없게 한다(트리거 실행에는 EXECUTE 권한이 필요 없다).
revoke execute on function access.handle_new_user() from authenticated, anon, public;
