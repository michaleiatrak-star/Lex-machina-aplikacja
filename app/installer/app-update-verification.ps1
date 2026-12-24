Set-StrictMode -Version Latest

function Normalize-Thumbprint([string]$Value) {
  return ($Value -replace '\s+', '').ToUpperInvariant()
}

function Get-UpdateVerificationMode([object]$Manifest) {
  if ($null -eq $Manifest.applicationUpdate) {
    throw "UPDATE_TRUST_POLICY_INVALID"
  }

  if (
    $Manifest.applicationUpdate.verification -eq
      "SHA256_AND_AUTHENTICODE_PINNED_PUBLISHER"
  ) {
    return "SIGNED_REQUIRED"
  }

  if (
    $Manifest.applicationUpdate.verification -eq
      "SHA256_REQUIRED_SIGNATURE_OPTIONAL" -and
    $Manifest.applicationUpdate.temporaryUnsignedAllowed -eq $true
  ) {
    return "UNSIGNED_ALLOWED"
  }

  throw "UPDATE_TRUST_POLICY_INVALID"
}

function Get-TrustedSignerThumbprints([object]$Manifest) {
  $mode = Get-UpdateVerificationMode $Manifest
  $raw = @(
    $Manifest.applicationUpdate.trustedSignerThumbprints
  )
  $trusted = @(
    $raw |
      ForEach-Object {
        Normalize-Thumbprint ([string]$_)
      } |
      Where-Object {
        $_ -match '^[A-F0-9]{40}$'
      } |
      Select-Object -Unique
  )

  if (
    $mode -eq "SIGNED_REQUIRED" -and
    $trusted.Count -lt 1
  ) {
    throw "UPDATE_TRUST_POLICY_EMPTY"
  }

  return $trusted
}

function ConvertTo-CanonicalProductVersion(
  [string]$Raw
) {
  $normalized = $Raw.Trim()
  if (
    $normalized -match
      '^(\d+)\.(\d+)\.(\d+)\.0$'
  ) {
    $normalized =
      "$($matches[1]).$($matches[2]).$($matches[3])"
  }

  if (
    $normalized -notmatch
      '^\d+\.\d+\.\d+$'
  ) {
    throw "UPDATE_INSTALLER_PRODUCT_VERSION_INVALID:$Raw"
  }

  return ([Version]$normalized).ToString()
}

function Assert-Authenticode(
  [string]$Installer,
  [string[]]$Trusted,
  [string]$ReceiptThumbprint
) {
  $signature =
    Get-AuthenticodeSignature -LiteralPath $Installer
  if (
    $signature.Status -ne 'Valid' -or
    $null -eq $signature.SignerCertificate
  ) {
    throw "UPDATE_SIGNATURE_INVALID:$($signature.Status)"
  }

  $actual =
    Normalize-Thumbprint(
      $signature.SignerCertificate.Thumbprint
    )
  if (
    $Trusted -notcontains $actual
  ) {
    throw "UPDATE_SIGNER_NOT_TRUSTED:$actual"
  }
  if (
    $actual -ne
      (Normalize-Thumbprint $ReceiptThumbprint)
  ) {
    throw "UPDATE_RECEIPT_SIGNER_MISMATCH"
  }

  return $actual
}

function Assert-InstallerProductVersion(
  [string]$Installer,
  [Version]$Expected
) {
  $raw =
    [string](
      Get-Item -LiteralPath $Installer
    ).VersionInfo.ProductVersion
  if (
    [string]::IsNullOrWhiteSpace($raw)
  ) {
    throw "UPDATE_INSTALLER_PRODUCT_VERSION_MISSING"
  }

  $actual =
    ConvertTo-CanonicalProductVersion $raw
  if (
    [Version]$actual -ne $Expected
  ) {
    throw "UPDATE_INSTALLER_PRODUCT_VERSION_MISMATCH:expected=$Expected actual=$actual"
  }

  return $actual
}

# Copies and removals of the installed application go through robocopy: the backup folder
# adds about 70 characters to paths already deep in node_modules, and Copy-Item and
# Remove-Item of Windows PowerShell 5.1 stop at 260 (0.1.62 -> 0.1.63 aborted on
# ...\@ai-sdk\provider\src\embedding-model-middleware\v3\embedding-model-v3-middleware.ts).
function Copy-TreeLong([string]$Source, [string]$Destination, [string[]]$Extra = @()) {
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  # No 2>&1: in Windows PowerShell 5.1 with ErrorActionPreference Stop a redirected stderr line
  # of a native program is thrown as an error (robocopy reports on stdout).
  # /MT:8: tens of thousands of small files (node_modules, Python packages) copy in parallel.
  $output = & robocopy.exe $Source $Destination /E /COPY:DAT /DCOPY:DAT /MT:8 /R:2 /W:1 /NP /NFL /NDL /NJH /NJS @Extra
  # robocopy: 0-7 = copied (with or without extra files), 8 and more = failure.
  if ($LASTEXITCODE -ge 8) {
    throw "UPDATE_COPY_FAILED:${LASTEXITCODE}:${Source} -> ${Destination} :: $((@($output) | Select-Object -Last 3) -join ' | ')"
  }
}

# The backup before an update. runtime\node, runtime\python and runtime\models stay in place
# during an update (the installer replaces only the thin payload; the bootstrap replaces node or
# python by removing the folder, pip removes a file before writing it, models only add missing
# ones), so their large files go into the backup as hard links: no copy of several GB on every
# update. Files the update rewrites in place (Visual C++ DLLs placed next to executables) and
# everything else are copied. A volume or file system without hard links falls back to a copy.
$script:LexBackupLinkFolders = @("runtime\node\", "runtime\python\", "runtime\models\")
$script:LexBackupLinkMinBytes = 1048576
$script:LexBackupRewritten = '^(vcruntime|msvcp|concrt|vccorlib)[0-9_]*\.dll$'

function ConvertTo-LongPath([string]$Path) {
  if ($Path.StartsWith("\\?\")) { return $Path }
  if ($Path.StartsWith("\\")) { return "\\?\UNC\" + $Path.Substring(2) }
  return "\\?\" + $Path
}

function Initialize-HardLinkApi {
  if (-not ("LexUpdate.HardLink" -as [type])) {
    Add-Type -Namespace LexUpdate -Name HardLink -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
public static extern bool CreateHardLinkW(string lpFileName, string lpExistingFileName, System.IntPtr lpSecurityAttributes);
'@
  }
}

function Get-BackupPlan([string]$Source, [string]$BackupBase) {
  $source = [IO.Path]::GetFullPath($Source).TrimEnd('\')
  $sameVolume = [string]::Equals(
    [IO.Path]::GetPathRoot($source),
    [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($BackupBase)),
    [StringComparison]::OrdinalIgnoreCase
  )
  $longSource = ConvertTo-LongPath $source
  $links = [System.Collections.Generic.List[string]]::new()
  $copies = [System.Collections.Generic.List[string]]::new()
  $copyBytes = [int64]0
  $linkBytes = [int64]0
  $directory = [IO.DirectoryInfo]::new($longSource)
  foreach ($file in $directory.EnumerateFiles("*", [IO.SearchOption]::AllDirectories)) {
    # FullName keeps the \\?\ prefix of the folder it was listed from; checked, not assumed.
    $full = $file.FullName
    $prefix = if ($full.StartsWith($longSource, [StringComparison]::OrdinalIgnoreCase)) { $longSource } else { $source }
    $relative = $full.Substring($prefix.Length).TrimStart('\')
    $inLinkFolder = $false
    foreach ($folder in $script:LexBackupLinkFolders) {
      if ($relative.StartsWith($folder, [StringComparison]::OrdinalIgnoreCase)) { $inLinkFolder = $true; break }
    }
    if (-not $inLinkFolder) { $copyBytes += $file.Length; continue }
    if ($file.Length -lt $script:LexBackupLinkMinBytes) { $copyBytes += $file.Length; continue }
    # Large files of the link folders are left out of robocopy (/MAX): linked, or copied one by one.
    if ($sameVolume -and $file.Name -notmatch $script:LexBackupRewritten) {
      $links.Add($relative)
      $linkBytes += $file.Length
    } else {
      $copies.Add($relative)
      $copyBytes += $file.Length
    }
  }
  return [pscustomobject]@{
    Source = $source
    Links = $links
    Copies = $copies
    CopyBytes = $copyBytes
    LinkBytes = $linkBytes
    TotalBytes = $copyBytes + $linkBytes
  }
}

function Backup-InstallTree([object]$Plan, [string]$Destination) {
  $source = $Plan.Source
  $destination = [IO.Path]::GetFullPath($Destination).TrimEnd('\')
  $excluded = @()
  foreach ($folder in $script:LexBackupLinkFolders) {
    $excluded += (Join-Path $source $folder.TrimEnd('\'))
  }
  Copy-TreeLong $source $destination (@("/XD") + $excluded)
  foreach ($folder in $script:LexBackupLinkFolders) {
    $from = Join-Path $source $folder.TrimEnd('\')
    if (-not [IO.Directory]::Exists((ConvertTo-LongPath $from))) { continue }
    Copy-TreeLong $from (Join-Path $destination $folder.TrimEnd('\')) @("/MAX:$($script:LexBackupLinkMinBytes - 1)")
  }
  $longSource = ConvertTo-LongPath $source
  $longDestination = ConvertTo-LongPath $destination
  foreach ($relative in $Plan.Copies) {
    $target = [IO.Path]::Combine($longDestination, $relative)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
    [IO.File]::Copy([IO.Path]::Combine($longSource, $relative), $target, $true)
  }
  $linked = 0
  $copied = 0
  if ($Plan.Links.Count -gt 0) { Initialize-HardLinkApi }
  foreach ($relative in $Plan.Links) {
    $existing = [IO.Path]::Combine($longSource, $relative)
    $target = [IO.Path]::Combine($longDestination, $relative)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
    if ([IO.File]::Exists($target)) { [IO.File]::Delete($target) }
    if ([LexUpdate.HardLink]::CreateHardLinkW($target, $existing, [IntPtr]::Zero)) {
      $linked++
    } else {
      [IO.File]::Copy($existing, $target, $true)
      $copied++
    }
  }
  return [pscustomobject]@{ Linked = $linked; CopiedInsteadOfLinked = $copied }
}

function Remove-TreeLong([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $empty = Join-Path ([IO.Path]::GetTempPath()) ("lex-empty-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $empty | Out-Null
  try {
    & robocopy.exe $empty $Path /MIR /R:2 /W:1 /NP /NFL /NDL /NJH /NJS | Out-Null
  } finally {
    Remove-Item -LiteralPath $empty -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue
}

# The installer's own log lies in the application folder, which the rollback deletes: before, only
# "UPDATE_INSTALLER_FAILED:2" was left of the reason (user report 2026-12-24, 0.2.110 -> 0.2.114).
# Copies the logs of this attempt next to the journal and returns the last lines that name the cause.
function Save-InstallLogs([string]$ApplicationRoot, [string]$Destination, [datetime]$Since) {
  $cause = @()
  foreach ($relative in @("bootstrap-install.log", "runtime\bootstrap-install-error.log")) {
    try {
      $source = Join-Path $ApplicationRoot $relative
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { continue }
      if ((Get-Item -LiteralPath $source).LastWriteTimeUtc -lt $Since) { continue }
      Copy-Item -LiteralPath $source -Destination (Join-Path $Destination ("update-" + (Split-Path -Leaf $source))) -Force
      if ($cause.Count) { continue }
      $cause = @(
        Get-Content -LiteralPath $source -Encoding UTF8 |
          Where-Object { $_ -match '(?i)(BOOTSTRAP_|_FAILED|_MISSING|VC_APPLOCAL|Exception|\bError\b)' } |
          Select-Object -Last 2 |
          ForEach-Object { $line = "$_".Trim(); if ($line.Length -gt 160) { $line.Substring(0, 160) } else { $line } }
      )
    } catch { }
  }
  return ($cause -join " | ")
}
