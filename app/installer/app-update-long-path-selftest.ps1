# The backup of the installed application before an update and its removal, on paths longer
# than 260 characters, in Windows PowerShell 5.1 (the update runner's host). 0.1.62 -> 0.1.63
# aborted here: Copy-Item could not reach a file deep in node_modules once the backup folder
# was added to the path.
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot "app-update-verification.ps1")

function Long([string]$Path) { return "\\?\" + $Path }

$root = Join-Path ([IO.Path]::GetTempPath()) ("lex-long-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$source = Join-Path $root "install"
$deep = $source + "\runtime\app\node_modules\@ai-sdk\google\node_modules\@ai-sdk\provider\src\embedding-model-middleware\v3"
$deep = $deep + ("\" + ("x" * 40)) * 3
$file = Join-Path $deep "embedding-model-v3-middleware.ts"
[IO.Directory]::CreateDirectory((Long $deep)) | Out-Null
[IO.File]::WriteAllText((Long $file), "export {};")
[IO.File]::WriteAllText((Long (Join-Path $source "app.exe")), "MZ")

$backup = Join-Path $root ("update-backups\20261104121420-abcdef\install")
$copied = $file.Replace($source, $backup)
if ($copied.Length -le 300) { throw "LONG_PATH_SELFTEST_NOT_LONG:$($copied.Length)" }

try {
  Copy-TreeLong $source $backup
  if (-not [IO.File]::Exists((Long $copied))) { throw "LONG_PATH_SELFTEST_NOT_COPIED:$copied" }
  if ([IO.File]::ReadAllText((Long $copied)) -ne "export {};") { throw "LONG_PATH_SELFTEST_CONTENT" }
  if (-not [IO.File]::Exists((Long (Join-Path $backup "app.exe")))) { throw "LONG_PATH_SELFTEST_TOP_FILE" }

  Remove-TreeLong (Join-Path $root "update-backups")
  if ([IO.Directory]::Exists((Long (Join-Path $root "update-backups")))) { throw "LONG_PATH_SELFTEST_NOT_REMOVED" }

  # The installer's log of this attempt outlives the rollback, an older one is left out.
  $logs = Join-Path $root "logs"
  [IO.Directory]::CreateDirectory($logs) | Out-Null
  [IO.File]::WriteAllText((Join-Path $source "bootstrap-install.log"), "step 1`r`nBOOTSTRAP_DOWNLOAD_FAILED:node timeout`r`nend")
  $cause = Save-InstallLogs $source $logs ((Get-Date).ToUniversalTime().AddMinutes(-1))
  if ($cause -ne "BOOTSTRAP_DOWNLOAD_FAILED:node timeout") { throw "INSTALL_LOG_SELFTEST_CAUSE:$cause" }
  if (-not [IO.File]::Exists((Join-Path $logs "update-bootstrap-install.log"))) { throw "INSTALL_LOG_SELFTEST_NOT_KEPT" }
  $stale = Save-InstallLogs $source $logs ((Get-Date).ToUniversalTime().AddMinutes(5))
  if ($stale) { throw "INSTALL_LOG_SELFTEST_STALE:$stale" }

  # The update backup: large files of runtime\python are hard links, small ones and the Visual C++
  # DLLs rewritten in place are copies, deep paths included.
  $bigBytes = New-Object byte[] 1500000
  (New-Object Random 7).NextBytes($bigBytes)
  $pythonDir = Join-Path $source "runtime\python"
  $deepPython = $pythonDir + "\Lib\site-packages\torch\lib" + ("\" + ("y" * 40)) * 4
  [IO.Directory]::CreateDirectory((Long $deepPython)) | Out-Null
  [IO.File]::WriteAllBytes((Long (Join-Path $pythonDir "big.bin")), $bigBytes)
  [IO.File]::WriteAllBytes((Long (Join-Path $deepPython "torch_cpu.dll")), $bigBytes)
  [IO.File]::WriteAllBytes((Long (Join-Path $pythonDir "vcruntime140.dll")), $bigBytes)
  [IO.File]::WriteAllText((Long (Join-Path $pythonDir "python313._pth")), "Lib")
  $plan = Get-BackupPlan $source (Join-Path $root "update-backups")
  if ($plan.Links.Count -ne 2) { throw "LONG_PATH_SELFTEST_LINK_PLAN:$($plan.Links -join ',')" }
  if ($plan.Copies.Count -ne 1) { throw "LONG_PATH_SELFTEST_COPY_PLAN:$($plan.Copies -join ',')" }
  $linkedBackup = Join-Path $root "update-backups\linked\install"
  $result = Backup-InstallTree $plan $linkedBackup
  if ($result.Linked -ne 2 -or $result.CopiedInsteadOfLinked -ne 0) { throw "LONG_PATH_SELFTEST_LINK_RESULT:$($result.Linked)/$($result.CopiedInsteadOfLinked)" }
  $backedPython = Join-Path $linkedBackup "runtime\python"
  foreach ($name in @("big.bin", "vcruntime140.dll")) {
    $bytes = [IO.File]::ReadAllBytes((Long (Join-Path $backedPython $name)))
    if ($bytes.Length -ne $bigBytes.Length) { throw "LONG_PATH_SELFTEST_LINK_CONTENT:$name" }
  }
  $deepBacked = $deepPython.Replace($source, $linkedBackup)
  if (-not [IO.File]::Exists((Long (Join-Path $deepBacked "torch_cpu.dll")))) { throw "LONG_PATH_SELFTEST_DEEP_LINK_MISSING" }
  if ([IO.File]::ReadAllText((Long (Join-Path $backedPython "python313._pth"))) -ne "Lib") { throw "LONG_PATH_SELFTEST_SMALL_COPY" }
  if ([IO.File]::ReadAllText((Long $copied.Replace($backup, $linkedBackup))) -ne "export {};") { throw "LONG_PATH_SELFTEST_REST_NOT_COPIED" }
  $links = @(& fsutil.exe hardlink list (Join-Path $backedPython "big.bin"))
  if ($links.Count -lt 2) { throw "LONG_PATH_SELFTEST_NOT_A_HARD_LINK:$($links -join ' | ')" }
  $vcLinks = @(& fsutil.exe hardlink list (Join-Path $backedPython "vcruntime140.dll"))
  if ($vcLinks.Count -ne 1) { throw "LONG_PATH_SELFTEST_REWRITTEN_DLL_LINKED" }
  # Replacing a file in the installation (delete, then write: pip, the bootstrap) keeps the backup.
  [IO.File]::Delete((Long (Join-Path $pythonDir "big.bin")))
  [IO.File]::WriteAllText((Long (Join-Path $pythonDir "big.bin")), "new")
  if ([IO.File]::ReadAllBytes((Long (Join-Path $backedPython "big.bin"))).Length -ne $bigBytes.Length) { throw "LONG_PATH_SELFTEST_BACKUP_CHANGED" }
  # Restoring from such a backup gives the old file back; removing the backup keeps the installation.
  Remove-TreeLong (Join-Path $root "update-backups\linked")
  if ([IO.File]::ReadAllBytes((Long (Join-Path $deepPython "torch_cpu.dll"))).Length -ne $bigBytes.Length) { throw "LONG_PATH_SELFTEST_SOURCE_LOST" }

  $failed = $false
  try { Copy-TreeLong (Join-Path $root "missing") (Join-Path $root "target") } catch { $failed = $_.Exception.Message -like "UPDATE_COPY_FAILED:*" }
  if (-not $failed) { throw "LONG_PATH_SELFTEST_MISSING_SOURCE_NOT_REPORTED" }
} finally {
  Remove-TreeLong $root
}
Write-Host "Application update backup on long paths self-test: PASS ($($copied.Length) characters, PowerShell $($PSVersionTable.PSVersion))"
# robocopy leaves 1 ("files copied") in $LASTEXITCODE, which would become the exit code.
exit 0
