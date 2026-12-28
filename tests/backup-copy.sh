#!/usr/bin/env bash
# Exercise the deployed script against synthetic data in a temporary directory only.
set -euo pipefail
tmp=$(mktemp -d)
sed -e 's|/var/lib/semicolon-backup-status|$PWD/markers|' \
    -e 's|/var/backups/semicolon|./dumps|' scripts/deploy/copy-backup.sh > "$tmp/copy.sh"
cd "$tmp"
mkdir markers dumps copies
file=semicolon_production-20260101-123000.dump
trap 'rm -f -- markers/copied markers/copy "copies/$file" "dumps/$file" copy.sh; rmdir markers copies dumps; cd ..; rmdir "$tmp"' EXIT
printf 'sample\n' > "dumps/$file"
BACKUP_COPY_DIR='' bash copy.sh
grep -qx disabled markers/copy
export BACKUP_COPY_DIR="$PWD/copies"
bash copy.sh
grep -qx ok markers/copy
test -e markers/copied
cmp "dumps/$file" "copies/$file"
printf 'damaged\n' > "copies/$file"
if bash copy.sh; then exit 1; fi
grep -qx failed markers/copy
export BACKUP_COPY_DIR="$PWD/dumps/$file/invalid"
if bash copy.sh; then exit 1; fi
grep -qx failed markers/copy
