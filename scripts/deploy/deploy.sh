#!/usr/bin/env bash
# 서버 배포. semicolon-deploy.timer 가 1분마다 실행한다. 설치와 문제 해결: docs/DEPLOY.md
#
# production 에 새 커밋이 있고 GitHub 의 test 가 통과했으면: 새 폴더에 받기 -> 빌드 -> 교체·재시작 -> /health 확인.
# 빌드하는 동안 기존 서버는 계속 돈다. 새 버전이 응답하지 않으면 이전 버전으로 되돌리고, 그 커밋은 다시 시도하지 않는다.
# 환경변수(/etc/semicolon-backend.env)는 건드리지 않는다.
set -euo pipefail

REPO=semicollon-club/new_backend
BRANCH=production
ROOT=/srv/semicolon-backend
SERVICE=semicolon-backend.service
HEALTH=http://127.0.0.1:8788/health

cd "$ROOT"

current=$(basename "$(readlink current || true)") # 지금 실행 중인 커밋. 처음이면 빈 값
latest=$(git ls-remote "https://github.com/$REPO.git" "refs/heads/$BRANCH" | cut -f1)
if [[ ! $latest =~ ^[0-9a-f]{40}$ ]]; then
  echo "GitHub 에서 $BRANCH 를 읽지 못함"
  exit 1
fi
if [[ $latest == "$current" || $latest == "$(cat failed 2>/dev/null || true)" ]]; then exit 0; fi

# test 가 아직 끝나지 않았으면 다음 실행 때 다시 확인한다.
result=$(curl -fsS --max-time 20 "https://api.github.com/repos/$REPO/commits/$latest/check-runs?per_page=100" | node -e '
  const { check_runs } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const tests = check_runs.filter((run) => run.name === "test / test");
  if (tests.length === 0 || tests.some((run) => run.status !== "completed")) console.log("pending");
  else console.log(tests.every((run) => run.conclusion === "success") ? "success" : "failure");
')
if [[ $result == pending ]]; then exit 0; fi
if [[ $result != success ]]; then
  echo "$latest" > failed
  echo "배포하지 않음 (서버는 그대로): ${latest:0:7} 의 test 가 실패함"
  exit 1
fi

echo "배포 시작: ${current:0:7} -> ${latest:0:7}"
build=$(mktemp -d "$ROOT/releases/build.XXXXXX")
trap 'rm -rf -- "${build:?}"' EXIT
git clone --quiet --depth 1 --branch "$BRANCH" "https://github.com/$REPO.git" "$build"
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
rm -rf -- "releases/${latest:?}"
mv -- "$build" "releases/$latest"

# current 를 그 버전으로 바꾸고 재시작한 뒤, 응답할 때까지 최대 30초 기다린다.
switch_to() {
  ln -sfn "releases/$1" current.new && mv -T current.new current || return 1
  sudo /usr/bin/systemctl restart "$SERVICE" || return 1
  for _ in {1..30}; do
    sleep 1
    if curl -fs --max-time 3 -o /dev/null "$HEALTH"; then return 0; fi
  done
  return 1
}

if switch_to "$latest"; then
  rm -f failed
  # 되돌릴 때 쓸 수 있게 최근 3개만 남긴다.
  ls -1t releases | tail -n +4 | while read -r old; do rm -rf -- "releases/${old:?}"; done
  echo "배포 완료: ${latest:0:7}"
  exit 0
fi

echo "$latest" > failed
if [[ -n $current ]] && switch_to "$current"; then
  echo "배포 실패: ${latest:0:7} 가 응답하지 않아 이전 버전 ${current:0:7} 로 되돌림"
else
  echo "배포 실패: ${latest:0:7} 가 응답하지 않고 되돌리지도 못함. 서버를 직접 확인해야 함"
fi
exit 1
