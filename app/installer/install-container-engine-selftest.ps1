$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# Docker Desktop install outcomes (user 2026-12-12: "Docker Desktop nie zainstalował się"): what each
# winget and installer result means for the installer's message, and the signature check of the
# downloaded installer.
. (Join-Path $PSScriptRoot "install-container-engine.ps1") -Mode Functions

function Assert-Equal([object]$Actual, [object]$Expected, [string]$Code) {
  if ("$Actual" -ne "$Expected") { throw "CONTAINER_ENGINE_SELFTEST:$Code expected=$Expected actual=$Actual" }
}

Assert-Equal (Get-WingetOutcome 0 "") 0 "installed"
Assert-Equal (Get-WingetOutcome -1978335189 "") 0 "already-installed"
Assert-Equal (Get-WingetOutcome -1978334967 "") 2 "reboot-to-finish"
Assert-Equal (Get-WingetOutcome -1978334966 "") 8 "reboot-before-install"
Assert-Equal (Get-WingetOutcome -1978334964 "") 3 "cancelled"
Assert-Equal (Get-WingetOutcome -1978335174 "") 7 "policy"
Assert-Equal (Get-WingetOutcome -1978335226 "Installer failed with exit code: 1223") 3 "uac-refused"
Assert-Equal (Get-WingetOutcome -1978335226 "Instalator nie powiódł się, kod zakończenia: 3010") 2 "installer-restart"
# The Microsoft Store source, a download or anything else: Docker's own installer is tried.
Assert-Equal (Get-WingetOutcome -1978335163 "Failed to open the source.") "fallback" "source"
Assert-Equal (Get-WingetOutcome -1978335224 "") "fallback" "download"
# The log of 2026-12-12 10:29 (no DNS for msstore, winget asked for --source): Docker's own installer.
Assert-Equal (Get-WingetOutcome -2147012889 "Failed when searching source: msstore`r`nWinHttpSendRequest: 12007`r`nPlease specify one of them using the --source option to proceed.") "fallback" "msstore-dns"
Assert-Equal (Get-WingetOutcome -1978335226 "Installer failed with exit code: 1") "fallback" "other"

Assert-Equal (Get-InstallerOutcome 0) 0 "docker-ok"
Assert-Equal (Get-InstallerOutcome 3010) 2 "docker-restart"
Assert-Equal (Get-InstallerOutcome 1223) 3 "docker-uac"
Assert-Equal (Get-InstallerOutcome 1603) 1 "docker-failed"

Assert-Equal (Test-DockerSigner "Valid" "CN=Docker Inc, O=Docker Inc, L=Palo Alto, S=California, C=US") $true "signer"
Assert-Equal (Test-DockerSigner "Valid" 'CN="Docker, Inc.", O="Docker, Inc.", C=US') $true "signer-comma"
Assert-Equal (Test-DockerSigner "NotSigned" "CN=Docker Inc, O=Docker Inc") $false "unsigned"
Assert-Equal (Test-DockerSigner "Valid" "CN=Evil, O=Docker Incorporated Fake, C=US") $false "other-signer"
Assert-Equal (Test-DockerSigner "Valid" "CN=Docker Inc, O=Someone Else") $false "cn-only"

"CONTAINER_ENGINE_SELFTEST:OK"
