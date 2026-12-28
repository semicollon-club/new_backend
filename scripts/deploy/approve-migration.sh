#!/usr/bin/env bash
# 데이터가 사라질 수 있는 DB 구조 변경을 운영 DB 에 적용해도 된다고 승인한다. 사용: sudo semicolon-approve-migration
# 승인하면 다음 배포(1분 안)에서 백업한 뒤 적용한다.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "sudo 로 실행하세요."
  exit 1
fi
shopt -s nullglob
files=(/srv/semicolon-backend/production/waiting/*.sql)
if [[ ${#files[@]} -eq 0 ]]; then
  echo "승인을 기다리는 변경이 없습니다."
  exit 0
fi

for file in "${files[@]}"; do
  # 보여 준 내용과 승인하는 내용이 같도록 한 번만 읽는다.
  sql=$(cat -- "$file" && printf x)
  sql=${sql%x}
  printf '\n===== %s =====\n%s\n' "$(basename "$file")" "$sql"
  read -rp "이 변경으로 데이터가 사라질 수 있습니다. 운영 DB 에 적용하려면 yes 를 입력하세요: " answer
  if [[ $answer == yes ]]; then
    printf '%s' "$sql" | sha256sum | cut -d ' ' -f 1 >> /etc/semicolon-backend/approved-migrations
    echo "승인했습니다."
  else
    echo "승인하지 않았습니다."
  fi
done
