#!/usr/bin/env bash
# 마이그레이션 검사 (CI). 기준(BASE, 기본 origin/main) 과 HEAD 를 비교한다.
#  (a) 새로 추가된 supabase/migrations/*.sql 의 시각 접두어(14자리)가 기준의 마지막 마이그레이션보다 뒤여야 한다.
#  (b) 기준에 이미 있는 마이그레이션 파일은 수정·삭제·이름변경할 수 없다 (적용된 파일 불변).
#  (c) 새 마이그레이션에는 supabase/rollback/<접두어>_*_down.sql 짝이 있어야 한다 — 없으면 경고만.
# 사용: BASE=origin/main scripts/ci/check-migrations.sh
# 기준과 비교해 바뀐 마이그레이션이 없으면 "변경 없음" 으로 통과한다.
set -euo pipefail

BASE="${BASE:-origin/main}"
DIR="supabase/migrations"
RB_DIR="supabase/rollback"

in_ci() { [ "${GITHUB_ACTIONS:-}" = "true" ]; }
fail() { if in_ci; then echo "::error file=$1::$2"; else echo "오류: $1 — $2"; fi; }
warn() { if in_ci; then echo "::warning file=$1::$2"; else echo "경고: $1 — $2"; fi; }

if ! git rev-parse --verify --quiet "$BASE^{commit}" >/dev/null; then
  echo "기준 커밋 '$BASE' 를 찾을 수 없다 (actions/checkout 에 fetch-depth: 0 이 필요하다)." >&2
  exit 2
fi

changes="$(git diff --no-renames --name-status "$BASE...HEAD" -- "$DIR")"
if [ -z "$changes" ]; then
  echo "마이그레이션 변경 없음 (기준: $BASE)."
  exit 0
fi

# 기준의 마지막 마이그레이션 접두어 (기준 브랜치 끝 기준 — PR 이 열린 뒤 main 에 들어온 것도 포함)
last_base="$(git ls-tree --name-only "$BASE" "$DIR/" | sed -n 's#^.*/\([0-9]\{14\}\)_.*\.sql$#\1#p' | sort | tail -n 1)"
echo "기준($BASE) 마지막 마이그레이션 접두어: ${last_base:-없음}"

errors=0
added=()
while IFS=$'\t' read -r status path; do
  [ -z "$status" ] && continue
  case "$status" in
    A) added+=("$path") ;;
    M) fail "$path" "이미 적용된 마이그레이션을 수정했다. 새 마이그레이션 파일로 바꿔라."; errors=$((errors + 1)) ;;
    D) fail "$path" "이미 적용된 마이그레이션을 삭제했다. 되돌리려면 새 마이그레이션을 추가하라."; errors=$((errors + 1)) ;;
    *) fail "$path" "허용되지 않는 변경($status). 기존 마이그레이션은 바꿀 수 없다."; errors=$((errors + 1)) ;;
  esac
done <<< "$changes"

for path in ${added[@]+"${added[@]}"}; do
  name="$(basename "$path")"
  if ! [[ "$name" =~ ^([0-9]{14})_[a-z0-9_]+\.sql$ ]]; then
    case "$name" in
      *.sql) fail "$path" "이름은 <14자리 시각>_<소문자_이름>.sql 이어야 한다." ; errors=$((errors + 1)) ;;
      *) echo "건너뜀(.sql 아님): $path" ;;
    esac
    continue
  fi
  prefix="${BASH_REMATCH[1]}"
  if [ -n "$last_base" ] && [[ ! "$prefix" > "$last_base" ]]; then
    fail "$path" "시각 접두어 $prefix 가 기준의 마지막($last_base) 보다 뒤가 아니다. 접두어를 새 시각으로 바꿔라."
    errors=$((errors + 1))
  fi
  same=("$DIR"/"${prefix}"_*.sql)
  dup="${#same[@]}"
  if [ "$dup" -gt 1 ]; then
    fail "$path" "같은 시각 접두어 $prefix 를 쓰는 마이그레이션이 ${dup}개다."
    errors=$((errors + 1))
  fi
  if ! ls "$RB_DIR"/"${prefix}"_*_down.sql >/dev/null 2>&1; then
    warn "$path" "롤백 짝이 없다: $RB_DIR/${name%.sql}_down.sql"
  fi
  echo "추가: $path"
done

if [ "$errors" -gt 0 ]; then
  echo "마이그레이션 검사 실패: ${errors}건."
  exit 1
fi
echo "마이그레이션 검사 통과 (추가 ${#added[@]}건)."
