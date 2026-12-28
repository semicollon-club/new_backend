#!/usr/bin/env bash
# 운영 DB 를 백업하고, 그 백업이 실제로 복원되는지 확인한다.
# semicolon-backup.timer 가 매일, deploy.sh 가 DB 구조를 바꾸기 직전에 실행한다. 복원 방법: docs/DEPLOY.md
set -euo pipefail

DB=semicolon_production
CHECK=semicolon_restore_check
DIR=/var/backups/semicolon
KEEP_DAYS=30

# 테이블마다 줄 수를 센다.
rows() {
  psql -XAtq -v ON_ERROR_STOP=1 -d "$1" -c "
    select table_name || '=' || (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from web.%I', table_name), false, true, '')))[1]
      from information_schema.tables where table_schema = 'web' and table_type = 'BASE TABLE' order by 1" | paste -sd ' '
}

umask 077
file=$DIR/$DB-$(date +%Y%m%d-%H%M%S).dump
trap 'rm -f -- "$file.part"; dropdb --if-exists "$CHECK" 2>/dev/null' EXIT

before=$(rows "$DB")
pg_dump --format=custom --file="$file.part" "$DB"
after=$(rows "$DB")

dropdb --if-exists "$CHECK" 2>/dev/null
createdb --template=template0 "$CHECK"
pg_restore --exit-on-error --dbname="$CHECK" "$file.part"
restored=$(rows "$CHECK")
# 백업하는 사이에 데이터가 바뀌었으면 줄 수는 비교하지 않는다.
if [[ $before == "$after" && $restored != "$before" ]]; then
  echo "백업 실패: 복원한 줄 수가 다름 (원본: $before / 복원: $restored)"
  exit 1
fi

mv -- "$file.part" "$file"
if [[ -f /var/lib/semicolon-backup-status/verified ]]; then
  touch /var/lib/semicolon-backup-status/verified
fi
find "$DIR" -name "$DB-*.dump" -mtime +"$KEEP_DAYS" -delete
echo "백업 완료, 복원 확인함: $(basename "$file") ($restored)"
