#!/usr/bin/env bash
# 백업을 다른 기기의 폴더에도 복사한다. 서버 디스크가 고장 나도 데이터가 남게 하기 위한 것이다.
# 복사할 곳은 /etc/semicolon-backend/backup.env 의 BACKUP_COPY_DIR 로 정한다. 없으면 복사하지 않는다.
set -euo pipefail

if [[ -z ${BACKUP_COPY_DIR:-} ]]; then exit 0; fi
if ! timeout 20 mkdir -p "$BACKUP_COPY_DIR"; then
  echo "복사하지 못함: $BACKUP_COPY_DIR 에 접근할 수 없음. 다음 백업 때 함께 복사함"
  exit 1
fi
# 지난번에 못 한 것까지, 아직 없는 파일을 모두 복사한다.
cd /var/backups/semicolon
for file in *.dump; do
  if [[ ! -s $BACKUP_COPY_DIR/$file ]]; then
    cp -- "$file" "$BACKUP_COPY_DIR/$file.part"
    cmp --quiet -- "$file" "$BACKUP_COPY_DIR/$file.part"
    mv -- "$BACKUP_COPY_DIR/$file.part" "$BACKUP_COPY_DIR/$file"
  fi
done
# 사본은 최근 60개를 남긴다. 서버에 없는 파일이라고 지우지 않는다: 서버 디스크를 새로 바꿨을 때 필요한 것이 이 사본이다.
cd "$BACKUP_COPY_DIR"
ls -1 semicolon_production-*.dump | sort | head -n -60 | while read -r old; do rm -f -- "$old"; done
echo "복사 완료: $BACKUP_COPY_DIR ($(ls -1 semicolon_production-*.dump | wc -l)개)"
