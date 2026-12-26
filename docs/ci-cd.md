# CI/CD

GitHub Actions 두 개로 검사와 배포를 한다. 손으로 마이그레이션을 밀거나 배포 명령을 돌리지 않는다.

## 흐름

```
PR 열기·갱신 ──▶ CI (.github/workflows/ci.yml, 병렬)
                  ├─ check       typecheck · lint · unit · next build (비밀값 없이, 더미 env)
                  ├─ int         로컬 Supabase(Docker) → npm run test:int
                  ├─ e2e         로컬 Supabase + Playwright(chromium) → npm run test:e2e (실패 시 기록 artifact)
                  │              (브라우저는 ~/.cache/ms-playwright 를 package-lock 해시 키로 캐시, supabase start 는 실패 시 1회 재시도)
                  └─ migrations  scripts/ci/check-migrations.sh (기준 브랜치와 비교)

main 에 병합(또는 직접 푸시) ──▶ Deploy (.github/workflows/deploy.yml, 순서대로)
                  check    typecheck · lint · unit (직접 푸시 대비)
                     │ 성공해야
                     ▼
                  wait-exams  원격 DB 에 진행 중인 모의고사 응시가 있으면 끝날 때까지 기다림 (최대 20분, 넘기면 경고 후 진행)
                              (확인 뒤 실제 전환까지 수 분 사이에 시작한 응시는 보호하지 못한다 — 무중단 배포 2~5 조각이 답 저장 자체를 끊기지 않게 한다)
                     │
                     ▼
                  migrate  마이그레이션 검사 → supabase link → 미리보기(--dry-run) → 원격 DB 에 적용
                     │ 성공해야
                     ▼
                  deploy   vercel pull → vercel build --prod → 운영 배포 (URL 은 job summary)
```

- 원격 DB 에 새 마이그레이션이 없으면 migrate 는 아무것도 하지 않고 통과한다.
- check 나 migrate 가 실패하면 다음 단계는 돌지 않는다 (옛 코드가 그대로 운영에 남는다).
- 배포는 `deploy-main` 동시성 그룹으로 한 번에 하나씩. 진행 중인 배포는 끊지 않고, 그 사이 여러 번 푸시하면 대기 중인 것은 가장 최근 하나만 남는다.
- main 에 직접 푸시해도 같은 Deploy 를 탄다 (급할 때). PR CI(통합·e2e)는 거치지 않지만 Deploy 의 check 와 마이그레이션 검사는 거친다. CI 는 main 푸시에서 돌지 않는다.
- Vercel 의 main 자동 배포는 `vercel.json` 의 `git.deploymentEnabled.main: false` 로 껐다. 다른 브랜치 미리보기 배포는 그대로다.
- 푸시 → 운영 적용은 대략 4~6분 (check 1.5분 + 마이그레이션 30초~1분 + 빌드·배포 2~3분).

## 저장소 secrets

GitHub 저장소 → Settings → Secrets and variables → Actions → New repository secret.

| 이름 | 쓰는 곳 | 얻는 곳 |
| --- | --- | --- |
| `SUPABASE_ACCESS_TOKEN` | migrate (link, push) | Supabase 대시보드 → 오른쪽 위 계정 → Access Tokens → Generate new token |
| `SUPABASE_DB_PASSWORD` | migrate (push) | 운영 프로젝트의 DB 비밀번호 (프로젝트 만들 때 정한 값. 잊었으면 Project Settings → Database → Reset database password — 바꾸면 그 비밀번호를 쓰는 다른 곳도 고쳐야 한다) |
| `VERCEL_TOKEN` | deploy | Vercel → Account Settings → Tokens → Create (범위: 이 프로젝트가 있는 팀/계정) |
| `VERCEL_ORG_ID` | deploy | 로컬에서 `vercel link` 뒤 생기는 `.vercel/project.json` 의 `orgId` |
| `VERCEL_PROJECT_ID` | deploy | 같은 파일의 `projectId` |

CI(ci.yml) 는 비밀값을 쓰지 않는다. 통합·e2e 는 러너 안의 로컬 Supabase 와 그 데모 키만 쓴다.

**순서 주의:** 이 워크플로가 main 에 들어가는 순간부터 main 푸시는 Deploy 로만 배포된다. secrets 를 먼저 등록한 뒤 병합한다. 등록 전에 병합하면 migrate 가 실패하고 배포가 멈춘다 (Actions 탭에서 secrets 등록 후 Re-run).

## 브랜치 보호 (권장)

Settings → Branches(또는 Rules → Rulesets) → `main`:

- Require a pull request before merging
- Require status checks to pass: `typecheck · lint · unit · build`, `통합 (로컬 Supabase)`, `e2e (Playwright)`, `마이그레이션 검사`
- Require branches to be up to date before merging — 마이그레이션 시각 순서 검사가 main 최신 기준으로 돌게 한다
- 관리자 우회(직접 푸시)를 허용할지는 운영자가 정한다. 우회해도 Deploy 는 같은 순서로 돈다.

## 마이그레이션 규칙

- **적용된 파일은 고치지 않는다.** main 에 있는 `supabase/migrations/*.sql` 을 수정·삭제·이름변경하면 CI 가 실패한다. 바꿀 것은 새 파일로 쓴다.
- **시각 접두어는 만든 순간의 실제 시각(UTC 초 단위, `date -u +%Y%m%d%H%M%S` 또는 `npx supabase migration new <이름>`)** 으로 하고 `000000` 처럼 손으로 반올림하지 않는다(병렬 작업 충돌 방지). main 의 마지막 것보다 뒤여야 한다. 이름은 `<YYYYMMDDHHMMSS>_<소문자_이름>.sql`. PR 이 열린 사이 main 에 더 늦은 마이그레이션이 들어왔으면 내 파일의 접두어를 새 시각으로 바꾼다.
- **확장 → 전환 (expand/contract).** 배포 순서가 DB 먼저, 코드 나중이므로 마이그레이션은 옛 코드와도 돌아야 한다. 열 이름 변경·삭제는 한 번에 하지 않는다: (1) 새 열·테이블·함수를 더하고 옛 것도 유지 → (2) 코드가 새 것을 쓰게 배포 → (3) 다음 PR 에서 옛 것을 지운다.
- **롤백 짝.** 새 마이그레이션마다 `supabase/rollback/<같은 이름>_down.sql` 을 둔다 (수동 실행용). 없으면 CI 가 경고만 낸다.
- 검사 스크립트는 로컬에서도 돌릴 수 있다: `BASE=origin/main bash scripts/ci/check-migrations.sh`.

## 수동 배포(workflow_dispatch)

main 에서만 돈다(다른 브랜치를 고르면 전부 건너뜀). 입력값 `skip_exam_wait` 를 켜면 진행 중인 모의고사를 기다리지 않는다(급한 수정용). 보통은 실패한 push 실행을 Re-run 하는 쪽이 간단하다.

## 마이그레이션 검사의 기준 커밋 (`deploy-base` 태그)

Deploy 의 마이그레이션 검사는 "마지막으로 검사를 통과한 커밋"을 가리키는 태그 `deploy-base` 와 HEAD 를 비교한다. 검사를 통과하면 원격 적용 **전에** 태그를 HEAD 로 옮긴다. 그래서 검사에 실패한 푸시 다음의 푸시도 실패한 변경을 건너뛰지 못하고, 원격 적용이 중간에 실패해도 다음 푸시는 통과한 커밋부터 비교한다.

- 태그를 가져오지 못하거나 없으면 배포를 **멈춘다**(건너뛰지 않는다).
- 기준이 HEAD 의 조상이 아니면(예: 더 새 배포 뒤에 옛 실행을 재실행) 멈춘다. 태그는 앞으로만 움직인다.
- 태그는 워크플로가 관리하며 평소엔 손으로 옮기지 않는다.

### 초기화 (첫 배포 전 한 번)

운영 DB 에 적용된 마이그레이션과 일치하는 main 커밋(= 마지막으로 손으로 마이그레이션을 적용한 뒤의 main)에 태그를 만든다.

```
git fetch origin
git tag deploy-base origin/main
git push origin deploy-base
```

## 재실행(Re-run) 주의

실패한 실행을 Re-run 하기 전에 그 실행의 커밋이 **현재 main 최신**인지 확인한다. 더 새 배포가 이미 나갔다면 옛 실행의 deploy job 만 재실행해도 운영 코드가 옛 커밋으로 돌아간다. 그런 경우 Re-run 대신 main 에서 Deploy 를 수동 실행(workflow_dispatch)한다. 마이그레이션 단계는 위 조상 검사 때문에 옛 커밋 재실행을 거부한다.
