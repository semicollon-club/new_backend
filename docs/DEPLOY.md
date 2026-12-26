# 브랜치와 자동 배포

| 브랜치 | 용도 | 푸시하면 |
| --- | --- | --- |
| `main` | 개발. 여러 수정을 모은다 | 테스트만 실행, 배포되지 않음 |
| `production` | 실서비스. 확인이 끝난 것만 PR 로 올린다 | 원격 PC 에 자동 배포 |

**`production` 에는 직접 푸시하지 않는다.** 배포 순서:

1. `main` 에 올린다. Actions 의 `test` 가 통과하는지 확인한다.
2. `main` → `production` PR 을 만든다. PR 에서도 `test` 가 돈다.
3. 통과하면 **merge commit 으로** 병합한다.

병합되면 `.github/workflows/deploy.yml` 이:

1. GitHub 서버에서 타입 검사·테스트·빌드를 한다. 실패하면 멈추고 서버는 그대로다.
2. 원격 PC 의 self-hosted runner 가 새 코드를 받아 빌드하고 재시작한다 (`scripts/deploy/deploy.ps1`).
3. `/health` 가 응답하지 않으면 이전 버전으로 되돌리고 실패로 표시한다.

## 처음 한 번만: 원격 PC 에 runner 설치

1. GitHub 저장소 **Settings → Actions → General** 에서 *Require approval for all external contributors* 를 켠다. 저장소를 비공개로 바꾸면 더 안전하다.
2. **Settings → Actions → Runners → New self-hosted runner → Windows** 를 연다.
3. 원격 PC 의 **관리자 PowerShell** 에서 `C:\semicolon_backend\actions-runner` 폴더를 만들어 이동한 뒤, 그 화면의 Download 명령을 실행한다 (`mkdir`·`cd` 줄은 빼고).
   `C:\actions-runner` 는 다른 프로젝트의 runner 가 쓰고 있으니 **절대 건드리지 않는다**.
4. Configure 는 화면의 명령 대신 아래를 쓴다. `<토큰>` 은 그 화면에 나온 값이다.

```powershell
.\config.cmd --unattended --url https://github.com/semicollon-club/new_backend --token <토큰> --name semicollon-worker-1 --labels semicolon-backend --runasservice --windowslogonaccount "NT AUTHORITY\SYSTEM"
```

runner 는 서비스로 등록되어 PC 를 켜면 자동으로 실행된다. 백엔드 작업(`semicolon-backend`)을 껐다 켜야 하므로 SYSTEM 계정을 쓴다.

서버 폴더 `C:\semicolon_backend\new_backend` 는 이 저장소를 clone 한 것이어야 하고, 직접 고친 파일이 없어야 한다 (`git status` 로 확인). 있으면 덮어쓰지 않고 배포를 멈춘다.

## 문제 해결

- 기록: GitHub 저장소의 **Actions** 탭. 배포가 *Queued* 에서 멈춰 있으면 원격 PC 나 runner 서비스가 꺼진 것이다.
- 다시 배포(재시작): **Actions → deploy → Run workflow** 에서 `production` 을 고른다.
- 되돌리기: `production` 에 `git revert` 커밋을 올린다. 예전 커밋으로 강제 푸시하지 않는다.
- `.env` 는 자동으로 바뀌지 않는다. 원격 PC 에서 고치고 다시 배포한다.

`production` 에 푸시할 수 있는 사람은 원격 PC 에서 SYSTEM 권한으로 코드를 실행할 수 있는 셈이다. 쓰기 권한은 믿을 수 있는 사람에게만 준다.
