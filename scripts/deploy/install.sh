#!/usr/bin/env bash
# 리눅스 서버에 DB, 백엔드, 자동 배포, 백업을 운영(production)과 개발(dev) 두 벌로 설치한다.
# 처음 한 번, 그리고 이 폴더의 파일을 고쳤을 때 다시 실행한다. 이미 있는 설정과 데이터는 건드리지 않는다.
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
sql() { (cd / && runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 "$@"); }
if ! sql -c "select 1" >/dev/null; then
  echo "PostgreSQL 이 실행 중이어야 합니다."
  exit 1
fi

# DB 는 네트워크로 접속할 수 없게 한다. 이 서버의 계정이 같은 이름의 DB 계정으로만 들어가므로 비밀번호도 없다.
if [[ -n $(sql -c "show listen_addresses") ]]; then
  sql -c "alter system set listen_addresses = ''"
  systemctl restart postgresql
fi
create_role() { if [[ -z $(sql -c "select 1 from pg_roles where rolname = '$1'") ]]; then sql -c "create role $1 $2"; fi; }
create_role web_api nologin # 백엔드가 받는 권한 묶음: web 스키마의 데이터 읽기와 쓰기

install -d -m 755 /etc/semicolon-backend /srv/semicolon-backend /usr/local/lib/semicolon-backend
touch /etc/semicolon-backend/approved-migrations

for target in production dev; do
  run_user=semicolon_$target           # 백엔드를 실행한다
  deploy_user=semicolon_${target}_deploy # 빌드하고 DB 구조를 바꾼다
  database=semicolon_$target
  for user in "$run_user" "$deploy_user"; do
    if ! id "$user" &>/dev/null; then
      useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$user"
    fi
  done
  install -d -m 755 -o "$deploy_user" -g "$deploy_user" "/srv/semicolon-backend/$target" "/srv/semicolon-backend/$target/releases"

  # 두 환경의 계정은 서로의 DB 에 접속할 수 없다.
  create_role "$run_user" "login in role web_api"
  create_role "$deploy_user" "login"
  if [[ -z $(sql -c "select 1 from pg_database where datname = '$database'") ]]; then
    sql -c "create database $database owner $deploy_user"
  fi
  sql -c "revoke all on database $database from public" -c "grant connect on database $database to $run_user"
  sql -d "$database" -c "set client_min_messages = warning" \
    -c "create schema if not exists web authorization $deploy_user" \
    -c "grant usage on schema web to web_api" \
    -c "alter default privileges for role $deploy_user in schema web grant select, insert, update, delete on tables to web_api" \
    -c "alter default privileges for role $deploy_user in schema web grant usage, select on sequences to web_api"

  if [[ ! -e /etc/semicolon-backend/$target.env ]]; then
    case $target in
      production) port=8788 origins=https://semicollon.com,https://www.semicollon.com ;;
      dev) port=8789 origins=https://dev.semicollon.com,http://localhost:5173 ;;
    esac
    cat > "/etc/semicolon-backend/$target.env" <<EOF
# 고친 뒤: sudo systemctl restart semicolon-backend@$target
PORT=$port
DEPLOY_ENV=$target
NODE_ENV=production
WEB_ORIGINS=$origins
COOKIE_SAMESITE=lax
DATABASE_URL=postgresql://$run_user@localhost/$database?host=/var/run/postgresql
APPLICATION_COHORT=1기
APPLICATIONS_OPEN=true
EOF
  fi
  chown "root:$deploy_user" "/etc/semicolon-backend/$target.env"
  chmod 640 "/etc/semicolon-backend/$target.env"
done

install -d -m 700 -o postgres -g postgres /var/backups/semicolon
if ! id semicolon_monitor &>/dev/null; then
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin semicolon_monitor
fi
install -d -m 755 -o root -g root /var/lib/semicolon-backup-status
if [[ ! -e /var/lib/semicolon-backup-status/verified ]]; then
  install -m 644 -o postgres -g postgres /dev/null /var/lib/semicolon-backup-status/verified
  touch -d @0 /var/lib/semicolon-backup-status/verified
fi
install -m 644 check-release.mjs monitor.mjs notify.mjs /usr/local/lib/semicolon-backend/
install -m 755 deploy.sh backup.sh copy-backup.sh /usr/local/lib/semicolon-backend/
install -m 755 approve-migration.sh /usr/local/sbin/semicolon-approve-migration
install -m 644 ./*.service ./*.timer /etc/systemd/system/

# 배포 계정이 관리자 권한으로 할 수 있는 일은 자기 환경의 재시작과, 운영 배포 전 백업뿐이다.
sudoers=$(mktemp)
cat > "$sudoers" <<'EOF'
semicolon_production_deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart semicolon-backend@production.service, /usr/bin/systemctl start semicolon-backup.service
semicolon_dev_deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart semicolon-backend@dev.service
EOF
visudo -cqf "$sudoers"
install -m 440 "$sudoers" /etc/sudoers.d/semicolon-backend
rm -f -- "$sudoers"

systemctl daemon-reload
systemctl enable --quiet semicolon-backend@production.service semicolon-backend@dev.service
systemctl enable --quiet --now semicolon-deploy@production.timer semicolon-deploy@dev.timer semicolon-backup.timer semicolon-monitor.timer
echo "설치했습니다. 1분 안에 production 과 main 의 최신 버전을 배포합니다."
