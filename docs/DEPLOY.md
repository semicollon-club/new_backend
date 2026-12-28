# 브랜치와 자동 배포

| 브랜치 | 환경 | 주소 | DB |
| --- | --- | --- | --- |
| `main` | 개발 (`dev`) | https://dev.semicollon.com | 개발 DB. 지어낸 데이터만 넣는다 |
| `production` | 운영 (`production`) | https://semicollon.com | 운영 DB |

작업 브랜치 → PR → `main` → 개발 사이트에서 확인 → PR → `production` 순서로 올린다.
`production` 은 보호되어 있어 관리자만 병합할 수 있다. **merge commit 으로** 병합한다.

병합하면 두 브랜치 모두 이렇게 배포된다.

1. GitHub 이 타입 검사·테스트·빌드를 한다. 실패하면 서버는 그대로다.
2. 서버가 1분마다 브랜치를 확인하다가, 테스트를 통과한 새 커밋을 받아 빌드한다 (`scripts/deploy/deploy.sh`). 그동안 기존 버전은 계속 돈다.
3. DB 구조 변경이 들어 있으면 적용한다 ([DATABASE.md](DATABASE.md)). 운영은 먼저 백업한다.
4. 서버에서 재시작 후 `/health` 와 `/ready` 의 환경과 커밋을 확인한다. 실패하면 이전 앱으로 되돌린다. DB는 그대로 남는다.
5. Actions의 `deploy` 는 개발 `https://dev.semicollon.com/api` 또는 운영 `https://www.semicollon.com/api` 를 최대 10분 확인한다. 308을 반환하는 루트 도메인은 사용하지 않는다. 외부 확인 실패만으로 서버가 롤백되지는 않는다.

## CI와 서버 업데이트 순서

- `main`은 PR과 `test` 성공이 필요하다. `production`은 같은 저장소의 `main`에서 시작하고 운영자가 병합한다. 별도 리뷰 승인은 요구하지 않는다. 서버가 찾는 검사명 `test`와 `test / test`를 유지한다.
- PR은 임시 PostgreSQL 16에서 빈 DB와 대상 브랜치의 DB를 각각 검증한다. 기존 마이그레이션을 편집하거나 삭제하지 않는다. 테스트 DB는 `localhost`의 전용 인스턴스로 한정하고 계정 생성 권한이 필요하다. 서버 DB 주소를 넣지 않는다.
- 병합 전에 기존 두 환경 파일의 `DEPLOY_ENV`, `DATABASE_URL` 사용자와 DB 이름(`semicolon_dev` 또는 `semicolon_production`), `WEB_ORIGINS`를 아래 설치 기본값과 대조한다. 운영에는 `https://semicollon.com,https://www.semicollon.com`, 개발에는 `https://dev.semicollon.com,http://localhost:5173`을 쓴다. 서버가 릴리스마다 40자리 `COMMIT_SHA`를 주입한다.
- 앱을 개발, 운영 순으로 배포하고 두 환경의 `/api/ready`가 모두 200이 된 뒤 서버에서 이 버전의 `sudo scripts/deploy/install.sh`를 다시 실행한다. 기존 환경 파일은 자동으로 덮어쓰지 않는다. 그전에는 기존 타이머와 GitHub의 새 외부 검사가 함께 동작한다.
- `/api/health`는 프로세스, `/api/version`은 환경과 SHA, `/api/ready`는 필수 DB 열의 읽기 권한까지 확인한다. 503이면 DB 권한·연결과 마이그레이션을 확인한다. 이전 SHA가 지속되면 아래 로그에서 승인 대기, 백업, 빌드, 롤백 여부를 확인한다.

GitHub 이 서버에 명령을 보내는 self-hosted runner 는 쓰지 않는다. 공개 저장소에서는 외부인의 PR 이 runner 에서 코드를 실행할 수 있기 때문이다. 서버가 스스로 받아 가므로 서버에 GitHub 토큰도 두지 않는다.

## 처음 한 번만: 서버에 설치

Ubuntu 24.04 에 Node 22 이상, git, Tailscale 이 설치되어 있어야 한다.

```bash
sudo apt install postgresql
git clone https://github.com/semicollon-club/new_backend.git
cd new_backend
sudo scripts/deploy/install.sh
sudo tailscale funnel --bg --https=443 8788     # 운영
sudo tailscale funnel --bg --https=8443 8789    # 개발
```

나온 주소를 프론트 저장소의 `vercel.json` 에 적는다. Tailscale 관리 화면에서 이 기기의 key expiry 를 꺼 두지 않으면 180일 뒤 연결이 끊긴다.

| 항목 | 위치 (`<환경>` 은 `production` 또는 `dev`) |
| --- | --- |
| 코드 | `/srv/semicolon-backend/<환경>/current` |
| 환경변수 | `/etc/semicolon-backend/<환경>.env` |
| 백엔드 | `semicolon-backend@<환경>.service`, 계정 `semicolon_<환경>` |
| 배포 확인 | `semicolon-deploy@<환경>.timer`, 계정 `semicolon_<환경>_deploy` |
| DB | `semicolon_<환경>`. 네트워크로는 접속할 수 없고, 위의 두 계정만 비밀번호 없이 들어간다 |

백엔드 계정은 자기 DB 의 데이터를 읽고 쓰기만 하고, 배포 계정은 자기 DB 의 구조를 바꾼다. 두 환경은 서로의 DB 에 접속할 수 없다. 모든 계정은 로그인할 수 없고, 서버의 개인 폴더와 내부 네트워크, Tailscale 의 다른 기기에 접근할 수 없다.

## 백업

매일 04:30 과 운영 DB 구조를 바꾸기 직전에 `/var/backups/semicolon` 에 백업한다. 백업할 때마다 임시 DB 에 복원해 열리는지 확인하고, 30일 동안 보관한다.

`/etc/semicolon-backend/backup.env` 에 `BACKUP_COPY_DIR=<폴더>` 를 적으면 다른 기기의 폴더에도 복사한다. 사본은 최근 60개를 남긴다.

복원하기. 지금 운영 DB 를 지우고 백업한 시점으로 되돌린다.

```bash
sudo systemctl stop semicolon-deploy@production.timer semicolon-backend@production
sudo -u postgres dropdb semicolon_production
sudo -u postgres createdb --owner=semicolon_production_deploy semicolon_production
sudo -u postgres pg_restore --exit-on-error --dbname=semicolon_production /var/backups/semicolon/<파일>
sudo scripts/deploy/install.sh    # 접속 권한을 다시 건다
sudo systemctl start semicolon-backend@production
```

## 문제 해결

운영 기준이다. 개발은 `production` 을 `dev` 로 바꾼다.

- 배포 기록: `journalctl -u semicolon-deploy@production --since today`
- 백엔드 기록: `journalctl -u semicolon-backend@production -n 50`
- 재시작: `sudo systemctl restart semicolon-backend@production`. 환경변수를 고친 뒤에도 재시작한다.
- 테스트에 실패했거나 응답하지 않은 커밋은 다시 시도하지 않는다. 같은 커밋을 다시 배포하려면 `sudo rm /srv/semicolon-backend/production/failed`.
- 되돌리기: `production` 에 `git revert` 커밋을 올린다. 예전 커밋으로 강제 푸시하지 않는다. DB 구조는 되돌아가지 않으므로 필요하면 새 변경 파일로 고친다.
- `scripts/deploy` 의 파일은 자동으로 바뀌지 않는다. 고쳤으면 서버에서 `sudo scripts/deploy/install.sh` 를 다시 실행한다.
