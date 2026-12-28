#!/usr/bin/env bash
# 리눅스 서버에 백엔드와 자동 배포를 설치한다. 처음 한 번, 그리고 이 폴더의 파일을 고쳤을 때 다시 실행한다.
# 사용: sudo scripts/deploy/install.sh   (자세한 순서: docs/DEPLOY.md)
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "sudo 로 실행하세요."
  exit 1
fi
cd "$(dirname "$0")"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo "Node 22 이상이 필요합니다."
  exit 1
fi

# 실행하는 계정과 빌드하는 계정을 나눈다. 둘 다 로그인할 수 없다.
for user in semicolon-web semicolon-deploy; do
  if ! id "$user" &>/dev/null; then
    useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$user"
  fi
done

install -d -m 755 -o semicolon-deploy -g semicolon-deploy /srv/semicolon-backend /srv/semicolon-backend/releases
install -d -m 755 /usr/local/lib/semicolon-backend
install -m 755 deploy.sh /usr/local/lib/semicolon-backend/deploy.sh
install -m 644 semicolon-backend.service semicolon-deploy.service semicolon-deploy.timer /etc/systemd/system/

# 빌드하는 계정에는 백엔드 재시작만 허용한다.
sudoers=$(mktemp)
echo 'semicolon-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart semicolon-backend.service' > "$sudoers"
visudo -cqf "$sudoers"
install -m 440 "$sudoers" /etc/sudoers.d/semicolon-deploy
rm -f -- "$sudoers"

systemctl daemon-reload
systemctl enable --quiet semicolon-backend.service
systemctl enable --quiet --now semicolon-deploy.timer

if [[ -f /etc/semicolon-backend.env ]]; then
  echo "설치했습니다. 1분 안에 production 의 최신 버전을 확인합니다."
else
  echo "설치했습니다. /etc/semicolon-backend.env 를 만들면 1분 안에 첫 배포가 시작됩니다 (docs/DEPLOY.md)."
fi
