#!/usr/bin/env bash
# 서버 배포. semicolon-deploy@<환경>.timer 가 1분마다 실행한다. 설치와 문제 해결: docs/DEPLOY.md
#   deploy.sh production   production 브랜치 -> 운영
#   deploy.sh dev          main 브랜치 -> 개발
#
# 브랜치에 새 커밋이 있고 GitHub 의 test 가 통과했으면:
# 새 폴더에 받기 -> 빌드 -> DB 구조 변경 (운영은 백업 먼저) -> 교체·재시작 -> /health 확인.
# 빌드하는 동안 기존 서버는 계속 돈다. 새 버전이 응답하지 않으면 이전 버전으로 되돌리고, 그 커밋은 다시 시도하지 않는다.
set -euo pipefail

target=${1:-}
case $target in
  production) branch=production migrate_options=(--approved /etc/semicolon-backend/approved-migrations) ;;
  dev) branch=main migrate_options=() ;;
  *) echo "사용: deploy.sh production|dev" && exit 1 ;;
esac
REPO=semicollon-club/new_backend
SERVICE=semicolon-backend@$target.service
port=$(sed -n 's/^PORT=//p' "/etc/semicolon-backend/$target.env")
[[ $port =~ ^[0-9]+$ ]] || exit 1

cd "/srv/semicolon-backend/$target"

current=$(basename "$(readlink current || true)") # 지금 실행 중인 커밋. 처음이면 빈 값
latest=$(git ls-remote "https://github.com/$REPO.git" "refs/heads/$branch" | cut -f1)
if [[ ! $latest =~ ^[0-9a-f]{40}$ ]]; then
  echo "GitHub 에서 $branch 를 읽지 못함"
  exit 1
fi
if [[ $latest == "$current" || $latest == "$(cat failed 2>/dev/null || true)" ]]; then exit 0; fi

# 이 커밋은 다시 시도하지 않는다. 고친 커밋을 올리거나 failed 파일을 지우면 다시 배포한다.
give_up() {
  echo "$latest" > failed
  echo "배포하지 않음 (서버는 그대로): ${latest:0:7} $1"
  exit 1
}

if [[ ! -d releases/$latest ]]; then
  # test 가 아직 끝나지 않았으면 다음 실행 때 다시 확인한다.
  result=$(curl -fsS --max-time 20 "https://api.github.com/repos/$REPO/commits/$latest/check-runs?per_page=100" | node -e '
    const { check_runs } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const tests = check_runs.filter((run) => run.app?.slug === "github-actions" && (run.name === "test" || run.name === "test / test"));
    if (tests.length === 0 || tests.some((run) => run.status !== "completed")) console.log("pending");
    else console.log(tests.every((run) => run.conclusion === "success") ? "success" : "failure");
  ')
  if [[ $result == pending ]]; then exit 0; fi
  if [[ $result != success ]]; then give_up "의 test 가 실패함"; fi

  echo "배포 시작: ${current:0:7} -> ${latest:0:7}"
  build=$(mktemp -d "$PWD/releases/build.XXXXXX")
  trap 'rm -rf -- "${build:?}"' EXIT
  git clone --quiet --depth 1 --branch "$branch" "https://github.com/$REPO.git" "$build"
  if [[ $(git -C "$build" rev-parse HEAD) != "$latest" ]]; then
    echo "그 사이 더 새로운 커밋이 올라옴. 다음 실행에서 배포함"
    exit 0
  fi
  if ! (cd "$build" &&
    npm ci --ignore-scripts --no-audit --no-fund --loglevel=error &&
    npm run --silent build &&
    npm prune --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error); then
    echo "배포하지 않음 (서버는 그대로): ${latest:0:7} 빌드 실패. 다음 실행에서 다시 시도함"
    exit 1
  fi
  rm -rf -- "${build:?}/.git"
  echo "COMMIT_SHA=$latest" > "$build/.env" # /health 에 실행 중인 커밋을 보여 준다
  chmod 755 "$build"
  mv -- "$build" "releases/$latest"
fi

# 빌드나 승인 대기 중 더 새 커밋이 올라왔다면 이전 버전으로 DB를 바꾸지 않는다.
head=$(git ls-remote "https://github.com/$REPO.git" "refs/heads/$branch" | cut -f1)
if [[ $head != "$latest" ]]; then exit 0; fi

# DB 구조 변경. 새 버전에 들어 있는 파일을, 이 환경의 DB 에만 접속할 수 있는 배포 계정으로 적용한다.
migrate() (
  cd "releases/$latest"
  export DATABASE_URL="postgresql://$(id -un)@localhost/semicolon_$target?host=/var/run/postgresql"
  exec node dist/migrate.js "$@"
)
if [[ -f releases/$latest/dist/migrate.js ]]; then
  status=0
  pending=$(migrate --pending "${migrate_options[@]}") || status=$?
  if [[ $status == 3 ]]; then
    if [[ $(cat waiting/commit 2>/dev/null || true) != "$latest" ]]; then
      rm -rf waiting
      mkdir waiting
      while read -r name; do cp "releases/$latest/db/migrations/$name" waiting/; done <<< "$pending"
      echo "$latest" > waiting/commit
      echo "승인을 기다림: 데이터가 사라질 수 있는 DB 구조 변경이 있음 (${pending//$'\n'/, }). 서버에서 sudo semicolon-approve-migration 을 실행"
    fi
    exit 0
  fi
  if [[ $status != 0 ]]; then give_up "의 DB 구조 변경 파일에 문제가 있음"; fi
  if [[ -n $pending ]]; then
    if [[ $target == production ]]; then
      sudo /usr/bin/systemctl start semicolon-backup.service || give_up "배포 전 백업에 실패함"
    fi
    migrate "${migrate_options[@]}" || give_up "의 DB 구조 변경에 실패함 (DB 도 그대로)"
  fi
fi

# current 를 그 버전으로 바꾸고 재시작한 뒤, 응답할 때까지 최대 30초 기다린다.
switch_to() {
  ln -sfn "releases/$1" current.new && mv -T current.new current || return 1
  sudo /usr/bin/systemctl restart "$SERVICE" || return 1
  node /usr/local/lib/semicolon-backend/check-release.mjs "$target" "$1" "$port" "${2:-}"
}

if switch_to "$latest"; then
  rm -rf failed waiting
  # 되돌릴 때 쓸 수 있게 최근 3개만 남긴다.
  ls -1t releases | tail -n +4 | while read -r old; do rm -rf -- "releases/${old:?}"; done
  echo "배포 완료: ${latest:0:7}"
  exit 0
fi

echo "$latest" > failed
# /ready 도입 전 릴리스도 복원할 수 있게 롤백은 /health의 환경과 SHA로 확인한다.
if [[ -n $current ]] && switch_to "$current" rollback; then
  echo "배포 실패: ${latest:0:7} 가 응답하지 않아 이전 버전 ${current:0:7} 로 되돌림 (적용한 DB 구조 변경은 남아 있음)"
else
  echo "배포 실패: ${latest:0:7} 가 응답하지 않고 되돌리지도 못함. 서버를 직접 확인해야 함"
fi
exit 1
