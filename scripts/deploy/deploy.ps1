# 원격 PC 배포. GitHub Actions(.github/workflows/deploy.yml)의 self-hosted runner 가 실행한다.
# 서버 폴더를 지정한 커밋으로 올리고: npm ci -> 빌드 -> 재시작 -> /health 확인.
# 도중에 실패하면 이전 커밋으로 되돌려 다시 켜고, Actions 에 실패로 표시한다. .env 는 건드리지 않는다.
param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
  [string]$Repo = 'C:\semicolon_backend\new_backend',
  [string]$TaskName = 'semicolon-backend',
  [int]$Port = 8788
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:GIT_TERMINAL_PROMPT = '0'

function Write-Log([string]$Message) {
  Write-Host "$(Get-Date -Format 'HH:mm:ss') $Message"
}

# 외부 명령 실행. 종료 코드가 0 이 아니면 오류를 던진다.
function Invoke-Tool([string]$Exe, [string[]]$Arguments) {
  $ErrorActionPreference = 'Continue' # PowerShell 5.1 은 stderr 출력만 있어도 오류로 본다
  $output = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) {
    $tail = ($output | Select-Object -Last 15) -join "`n"
    throw "$Exe $($Arguments -join ' ') 실패 (코드 $LASTEXITCODE)`n$tail"
  }
  return $output
}

function Invoke-Git([string[]]$Arguments) {
  # runner 계정과 폴더 소유자가 달라도 동작하게 이 폴더만 신뢰한다
  Invoke-Tool 'git' (@('-c', "safe.directory=$($Repo -replace '\\', '/')", '-C', $Repo) + $Arguments)
}

function Get-PortOwner {
  Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
}

function Restart-Backend {
  Stop-ScheduledTask -TaskName $TaskName
  for ($i = 0; $i -lt 10 -and (Get-PortOwner); $i++) { Start-Sleep 1 }
  # 스케줄러를 멈춰도 node 가 남아 있으면 옛 코드가 계속 응답하므로 직접 끈다
  foreach ($id in @(Get-PortOwner)) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq 'node') { Stop-Process -Id $id -Force }
    elseif ($process) { throw "$Port 포트를 다른 프로그램($($process.ProcessName))이 쓰고 있음" }
  }
  Start-ScheduledTask -TaskName $TaskName
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep 2
    try {
      $response = Invoke-WebRequest "http://localhost:$Port/health" -UseBasicParsing -TimeoutSec 5
      if ($response.StatusCode -eq 200) { return }
    } catch { }
  }
  throw '재시작 후 /health 가 응답하지 않음'
}

function Build-Backend {
  Push-Location $Repo
  try {
    Invoke-Tool 'npm.cmd' @('ci', '--ignore-scripts', '--no-audit', '--no-fund') | Out-Null
    Invoke-Tool 'npm.cmd' @('run', 'build') | Out-Null
  } finally { Pop-Location }
}

try {
  Get-ScheduledTask -TaskName $TaskName | Out-Null
  Invoke-Git @('fetch', '--quiet', 'origin', '+refs/heads/production:refs/remotes/origin/production') | Out-Null
  $current = "$(Invoke-Git @('rev-parse', 'HEAD'))".Trim()
  $base = "$(Invoke-Git @('merge-base', $current, $Commit))".Trim()
  if ($base -eq $Commit -and $current -ne $Commit) {
    Write-Log "건너뜀: 서버가 이미 더 새로운 버전임 ($($current.Substring(0, 7)))"
    exit 0
  }
  if ($base -ne $current) { throw "서버 폴더에 production 에 없는 커밋이 있음 ($current)" }
  # 원격 PC 에서 직접 고친 파일을 덮어쓰지 않는다
  $edited = Invoke-Git @('status', '--porcelain', '--untracked-files=no')
  if ($edited) { throw "서버 폴더에 직접 고친 파일이 있음. 정리한 뒤 다시 실행:`n$($edited -join "`n")" }
} catch {
  Write-Log "배포하지 않음 (서버는 그대로): $($_.Exception.Message)"
  exit 1
}

Write-Log "배포 시작: $($current.Substring(0, 7)) -> $($Commit.Substring(0, 7))"
try {
  Invoke-Git @('merge', '--ff-only', '--quiet', $Commit) | Out-Null
  Build-Backend
  Restart-Backend
  Write-Log "배포 완료: $($Commit.Substring(0, 7))"
} catch {
  Write-Log "배포 실패: $($_.Exception.Message)"
  try {
    Invoke-Git @('reset', '--hard', '--quiet', $current) | Out-Null
    Build-Backend
    Restart-Backend
    Write-Log "이전 버전으로 되돌림: $($current.Substring(0, 7))"
  } catch {
    Write-Log "되돌리기도 실패 - 원격 PC 를 직접 확인해야 함: $($_.Exception.Message)"
  }
  exit 1
}
