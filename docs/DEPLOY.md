# 브랜치와 자동 배포

| 브랜치 | 용도 | 푸시하면 |
| --- | --- | --- |
| `main` | 개발. 여러 수정을 모은다 | 테스트만 실행, 배포되지 않음 |
| `production` | 실서비스. 확인이 끝난 것만 PR 로 올린다 | 서버에 자동 배포 |

**`production` 에는 직접 푸시하지 않는다.** 배포 순서:

1. `main` 에 올린다. Actions 의 `test` 가 통과하는지 확인한다.
2. `main` → `production` PR 을 만든다. PR 에서도 `test` 가 돈다.
3. 통과하면 **merge commit 으로** 병합한다.

병합되면:

1. GitHub 이 타입 검사·테스트·빌드를 한다 (`.github/workflows/deploy.yml`). 실패하면 서버는 그대로다.
2. 서버가 1분마다 `production` 을 확인하다가, 테스트를 통과한 새 커밋을 받아 빌드하고 재시작한다 (`scripts/deploy/deploy.sh`). 빌드하는 동안 기존 버전은 계속 돈다.
3. `/health` 가 응답하지 않으면 서버가 이전 버전으로 되돌린다.
4. Actions 의 `deploy` 는 `https://semicollon.com/api/health` 에 새 커밋이 보일 때까지 기다렸다가 성공·실패를 표시한다.

GitHub 이 서버에 명령을 보내는 self-hosted runner 는 쓰지 않는다. 공개 저장소에서는 외부인의 PR 이 runner 에서 코드를 실행할 수 있기 때문이다. 서버가 스스로 받아 가므로 서버에 GitHub 토큰도 두지 않는다.

## 처음 한 번만: 서버에 설치

Ubuntu 24.04 에 Node 22 이상, git, Tailscale 이 설치되어 있어야 한다.

```bash
git clone https://github.com/semicollon-club/new_backend.git
cd new_backend
sudo scripts/deploy/install.sh
sudo install -m 600 .env.example /etc/semicolon-backend.env
sudo nano /etc/semicolon-backend.env
```

환경변수는 이렇게 바꾼다. 저장하면 1분 안에 첫 배포가 시작된다.

- `DATABASE_URL` 에 접속 문자열을 넣는다.
- `WEB_ORIGINS=https://semicollon.com`, `NODE_ENV=production`

`curl localhost:8788/health` 가 응답하면 인터넷에 공개한다. 서버를 다시 켜도 유지된다.

```bash
sudo tailscale funnel --bg 8788
```

나온 주소(`https://<기기 이름>.<tailnet>.ts.net`)를 프론트 저장소의 `vercel.json` 에 적는다. Tailscale 관리 화면에서 이 기기의 key expiry 를 꺼 두지 않으면 180일 뒤 연결이 끊긴다.

| 항목 | 위치 |
| --- | --- |
| 코드 | `/srv/semicolon-backend/current` (`releases` 의 커밋 폴더 하나를 가리킨다) |
| 환경변수 | `/etc/semicolon-backend.env` (root 만 읽을 수 있다) |
| 백엔드 | `semicolon-backend.service`, 실행 계정 `semicolon-web` |
| 배포 확인 | `semicolon-deploy.timer`, 빌드 계정 `semicolon-deploy` |

두 계정은 로그인할 수 없고, 서버의 개인 폴더와 내부 네트워크, Tailscale 의 다른 기기에 접근할 수 없다. 빌드 계정이 관리자 권한으로 할 수 있는 일은 백엔드 재시작뿐이다.

## 문제 해결

- 배포 기록: `journalctl -u semicolon-deploy --since today`
- 백엔드 기록: `journalctl -u semicolon-backend -n 50`
- 재시작: `sudo systemctl restart semicolon-backend`. 환경변수를 고친 뒤에도 재시작한다.
- 응답하지 않아 되돌린 커밋은 다시 시도하지 않는다. 원인을 고친 뒤 같은 커밋을 다시 배포하려면 `sudo rm /srv/semicolon-backend/failed`.
- 되돌리기: `production` 에 `git revert` 커밋을 올린다. 예전 커밋으로 강제 푸시하지 않는다.
- `scripts/deploy` 의 파일은 자동으로 바뀌지 않는다. 고쳤으면 서버에서 `sudo scripts/deploy/install.sh` 를 다시 실행한다.

`production` 에 푸시할 수 있는 사람은 서버에서 백엔드 코드를 실행할 수 있는 셈이다. 쓰기 권한은 믿을 수 있는 사람에게만 준다.
