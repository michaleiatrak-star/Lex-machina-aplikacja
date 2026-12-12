param(
  [ValidateSet("Check", "Install", "Decline", "Functions")]
  [string]$Mode = "Check"
)
# Docker Desktop for the local web search (SearXNG) and the browser for reading pages (Chromium,
# chromedp/headless-shell), installed with the application (user 2026-11-21). The application sets
# both up at its first start once a container engine answers (searxng-local.ts firstRunLocalSearch).
# Exit codes, read by windows/hooks.nsh:
#   10  a container engine (Docker or Podman) is already here
#   11  the user declined earlier (no question again on an update)
#   12  absent: ask the user
#    0  installed
#    2  installed, the computer must restart to finish (WSL 2)
#    1  installation failed for another reason (the log says which)
#    3  the administrator's consent (UAC) was refused or the installation cancelled
#    4  virtualization is off in the computer's firmware (BIOS/UEFI): Docker cannot run
#    5  the installer could not be downloaded (network)
#    6  this Windows is too old for Docker Desktop (Windows 10 22H2, build 19045, or Windows 11)
#    7  installation blocked by the organization's policy
#    8  Windows asks for a restart before installing: restart, then install from Settings
# Installation (user 2026-12-12: "Docker Desktop nie zainstalował się"): winget from its own source
# (the Microsoft Store source failing must not stop it), then, when winget is missing or fails for a
# reason other than the person, the policy or the machine, Docker's own installer from
# desktop.docker.com, checked by its Authenticode signature (Docker Inc) before it runs.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

# winget's own codes (github.com/microsoft/winget-cli, returnCodes.md) as signed 32-bit integers.
$WingetCodes = @{
  UpdateNotApplicable = -1978335189   # 0x8A15002B: already installed
  RebootToFinish      = -1978334967   # 0x8A150109
  RebootInitiated     = -1978334965   # 0x8A15010B
  RebootForInstall    = -1978334966   # 0x8A15010A
  CancelledByUser     = -1978334964   # 0x8A15010C
  AuthCancelled       = -1978335113   # 0x8A150077
  BlockedByPolicy     = -1978335174   # 0x8A15003A
  InstallBlocked      = -1978334961   # 0x8A15010F
  DownloadFailed      = -1978335224   # 0x8A150008
  DownloadSize        = -1978335186   # 0x8A15002E
  ZeroByteInstaller   = -1978335098   # 0x8A150086
  NoNetwork           = -1978334969   # 0x8A150107
}

# What winget's result means for the installation: an exit code of this script, or "fallback"
# (Docker's own installer is tried).
function Get-WingetOutcome([int]$Code, [string]$Output) {
  if ($Code -eq 0 -or $Code -eq $WingetCodes.UpdateNotApplicable) { return 0 }
  if ($Code -eq $WingetCodes.RebootToFinish -or $Code -eq $WingetCodes.RebootInitiated) { return 2 }
  if ($Code -eq $WingetCodes.RebootForInstall) { return 8 }
  if ($Code -eq $WingetCodes.CancelledByUser -or $Code -eq $WingetCodes.AuthCancelled) { return 3 }
  if ($Code -eq $WingetCodes.BlockedByPolicy -or $Code -eq $WingetCodes.InstallBlocked) { return 7 }
  # The installer's own exit code in winget's output: 1223 = the UAC prompt was refused, 3010 = restart.
  if ($Output -match "(exit code|kod zako\S*|Exitcode)\D{0,4}1223\b") { return 3 }
  if ($Output -match "(exit code|kod zako\S*|Exitcode)\D{0,4}3010\b") { return 2 }
  return "fallback"
}

# Docker's own installer: exit code 0 installed, 3010 restart needed; anything else failed.
function Get-InstallerOutcome([int]$Code) {
  if ($Code -eq 0) { return 0 }
  if ($Code -eq 3010 -or $Code -eq 1641) { return 2 }
  if ($Code -eq 1223) { return 3 }
  return 1
}

# The signature of the downloaded installer: valid and issued to Docker Inc.
function Test-DockerSigner([string]$Status, [string]$Subject) {
  return ($Status -eq "Valid") -and ($Subject -match '(^|,\s*)O="?Docker,? Inc\.?"?(,|$)')
}

if ($Mode -eq "Functions") { return }

$stateDir = Join-Path $env:LOCALAPPDATA "LexMachina"
$declined = Join-Path $stateDir "container-engine-declined"
$log = Join-Path $stateDir "container-engine-install.log"

function Write-Log([string]$Text) {
  Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) $Text" -Encoding UTF8
}

function Test-ContainerEngine {
  foreach ($name in @("docker", "podman")) {
    if (Get-Command $name -ErrorAction SilentlyContinue) { return $true }
  }
  $programFiles = if ($env:ProgramFiles) { $env:ProgramFiles } else { "C:\Program Files" }
  return (Test-Path -LiteralPath (Join-Path $programFiles "Docker\Docker\resources\bin\docker.exe") -PathType Leaf)
}

function Finish([int]$Code, [string]$Why) {
  Write-Log "result=$Code $Why"
  exit $Code
}

New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

if ($Mode -eq "Check") {
  if (Test-ContainerEngine) { exit 10 }
  if (Test-Path -LiteralPath $declined -PathType Leaf) { exit 11 }
  exit 12
}

if ($Mode -eq "Decline") {
  Set-Content -LiteralPath $declined -Value (Get-Date -Format "o") -Encoding UTF8
  exit 11
}

if (Test-ContainerEngine) { exit 10 }

# ---- what the machine allows: said before a download of several hundred MB ----
$os = [Environment]::OSVersion.Version
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
Write-Log "start windows=$os arch=$arch user=$([Environment]::UserName)"
if ($os.Build -lt 19045) { Finish 6 "windows build $($os.Build) < 19045" }
try {
  $hypervisor = (Get-CimInstance Win32_ComputerSystem).HypervisorPresent
  # With a hypervisor running the firmware flag reads false: it is checked only without one.
  $firmware = if ($hypervisor) { $true } else { @(Get-CimInstance Win32_Processor | ForEach-Object { $_.VirtualizationFirmwareEnabled }) -notcontains $false }
  Write-Log "hypervisor=$hypervisor virtualizationFirmware=$firmware"
  if (-not $firmware) { Finish 4 "virtualization disabled in firmware" }
} catch {
  Write-Log "virtualization check unavailable: $($_.Exception.Message)"
}

# ---- 1. winget, from its own source ----
$winget = Get-Command winget -ErrorAction SilentlyContinue
if ($winget) {
  $arguments = @("install", "--exact", "--id", "Docker.DockerDesktop", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity")
  # PowerShell 5.1 turns a native program's stderr into errors under "Stop": "Continue" around the call.
  $ErrorActionPreference = "Continue"
  # winget writes UTF-8; read as the console's code page its Polish messages came out broken in the log
  # (user 2026-12-12). Without a console (started hidden by the installer) the setting may be refused.
  try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
  $version = & $winget.Source --version 2>&1 | Out-String
  $output = & $winget.Source @arguments 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ErrorActionPreference = "Stop"
  Write-Log "winget $($version.Trim()) exit=$code (0x$('{0:X8}' -f $code))`r`n$output"
  $outcome = Get-WingetOutcome $code $output
  if ($outcome -is [int] -and $outcome -eq 0 -and -not (Test-ContainerEngine)) { $outcome = "fallback" }
  if ($outcome -is [int]) { Finish $outcome "winget" }
  if (Test-ContainerEngine) { Finish 0 "winget (engine present)" }
} else {
  Write-Log "winget missing"
}

# ---- 2. Docker's own installer, checked by its signature ----
$platform = if ($arch -eq "ARM64") { "arm64" } else { "amd64" }
$url = "https://desktop.docker.com/win/main/$platform/Docker%20Desktop%20Installer.exe"
$installer = Join-Path $env:TEMP "LexMachina-DockerDesktopInstaller.exe"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing
} catch {
  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
  Finish 5 "download $url failed: $($_.Exception.Message)"
}
$signature = Get-AuthenticodeSignature -FilePath $installer
$subject = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { "" }
Write-Log "downloaded $url bytes=$((Get-Item -LiteralPath $installer).Length) signature=$($signature.Status) signer=$subject"
if (-not (Test-DockerSigner ([string]$signature.Status) $subject)) {
  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
  Finish 1 "installer signature not Docker Inc: $($signature.Status) $subject"
}
try {
  # The installer asks for the administrator itself; RunAs makes the prompt come at once.
  $process = Start-Process -FilePath $installer -ArgumentList @("install", "--quiet", "--accept-license", "--backend=wsl-2") -Verb RunAs -Wait -PassThru
  $code = $process.ExitCode
} catch {
  # A refused UAC prompt: Win32 error 1223, possibly wrapped by Start-Process.
  $inner = $_.Exception
  while ($inner -and -not ($inner -is [System.ComponentModel.Win32Exception])) { $inner = $inner.InnerException }
  $code = if ($inner) { $inner.NativeErrorCode } elseif ($_.Exception.Message -match "cancel|anulowa") { 1223 } else { -1 }
  Write-Log "start failed: $($_.Exception.Message)"
} finally {
  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
}
$outcome = Get-InstallerOutcome $code
if ($outcome -eq 1 -and (Test-ContainerEngine)) { $outcome = 2 }
Finish $outcome "docker installer exit=$code"
