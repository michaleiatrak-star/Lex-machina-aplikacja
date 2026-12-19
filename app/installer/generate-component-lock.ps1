param(
  [Parameter(Mandatory=$true)][string]$PayloadRoot,
  [Parameter(Mandatory=$true)][string]$Output,
  [bool]$NetworkRequiredAtInstall = $false,
  [bool]$IncludeBundledVisualCppRuntime = $true,
  [string]$HashCache = ""
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path $PayloadRoot).Path
$lockPath = Join-Path $root "component-lock.json"
$cachePath = if ($HashCache) { [IO.Path]::GetFullPath($HashCache) } else { $null }

# Hashes of node/, python/ and models/ are reused from the previous run when a file keeps its
# size, write time and creation time: an update leaves these folders in place and re-hashing
# several GB on every update made the installation minutes longer. runtime\app and the rest come
# from the installer with fixed timestamps (npm: 1985-10-26), so they are always hashed.
$reusable = '^(node|python|models)/'
$cache = @{}
if ($cachePath -and (Test-Path -LiteralPath $cachePath -PathType Leaf)) {
  # One line per file: path, bytes, write ticks, creation ticks, sha256 (tab-separated).
  try {
    foreach ($line in [IO.File]::ReadAllLines($cachePath)) {
      $cells = $line.Split("`t")
      if ($cells.Count -eq 5) {
        $cache[$cells[0]] = [pscustomobject]@{ bytes = $cells[1]; written = $cells[2]; created = $cells[3]; sha256 = $cells[4] }
      }
    }
  } catch { $cache = @{} }
}

# Same file set as Get-ChildItem -Recurse without -Force: hidden files and folders are skipped.
# Python bytecode caches (__pycache__, *.pyc) are not part of the payload: Python rebuilds them, their
# content changes from run to run, and their deep paths broke the offline install on Windows
# (MAX_PATH 260 under %TEMP%: modelscope\...\__pycache__\...cpython-313.pyc).
$hidden = [IO.FileAttributes]::Hidden
$found = [System.Collections.Generic.List[object]]::new()
$pending = [System.Collections.Generic.Stack[IO.DirectoryInfo]]::new()
$pending.Push([IO.DirectoryInfo]::new($root))
while ($pending.Count -gt 0) {
  $dir = $pending.Pop()
  foreach ($sub in $dir.EnumerateDirectories()) {
    if (($sub.Attributes -band $hidden) -or $sub.Name -eq "__pycache__") { continue }
    $pending.Push($sub)
  }
  foreach ($file in $dir.EnumerateFiles()) {
    if ($file.Attributes -band $hidden) { continue }
    if ($file.Extension -eq ".pyc") { continue }
    if ($file.FullName -eq $lockPath -or $file.FullName -eq $cachePath) { continue }
    $found.Add($file)
  }
}
$files = $found | Sort-Object FullName

$sha = [Security.Cryptography.SHA256]::Create()
$entries = [System.Collections.Generic.List[object]]::new()
$cacheRows = [System.Collections.Generic.List[string]]::new()
$reused = 0
foreach ($file in $files) {
  $relative = $file.FullName.Substring($root.Length).TrimStart([char]92, [char]47) -replace '\\','/'
  $written = $file.LastWriteTimeUtc.Ticks
  $created = $file.CreationTimeUtc.Ticks
  $hash = $null
  $previous = $cache[$relative]
  if ($previous -and $relative -match $reusable -and $previous.sha256 -match '^[0-9a-f]{64}$' -and
      [int64]$previous.bytes -eq $file.Length -and
      [int64]$previous.written -eq $written -and [int64]$previous.created -eq $created) {
    $hash = [string]$previous.sha256
    $reused++
  } else {
    $stream = [IO.File]::OpenRead($file.FullName)
    try { $hash = ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-','').ToLowerInvariant() }
    finally { $stream.Dispose() }
  }
  $entries.Add([pscustomobject][ordered]@{
    path = $relative
    bytes = $file.Length
    sha256 = $hash
  })
  if ($cachePath -and $relative -match $reusable) {
    $cacheRows.Add("$relative`t$($file.Length)`t$written`t$created`t$hash")
  }
}

$components = @(
  @{ id="node-runtime"; path="node"; required=$true },
  @{ id="python-runtime"; path="python"; required=$true },
  @{ id="lex-runtime"; path="app"; required=$true },
  @{ id="legal-corpus"; path="corpus"; required=$true },
  @{ id="paddle-ocr-pl"; path="models/paddle"; required=$true },
  @{ id="stanza-pl-ner"; path="models/stanza"; required=$true },
  @{ id="runtime-sidecar"; path="lex-runtime-sidecar.exe"; required=$true }
)
if ($IncludeBundledVisualCppRuntime) {
  $components += @{ id="visual-cpp-runtime"; path="prerequisites/vc_redist.x64.exe"; required=$true }
}

# One pass over the files instead of one filter per component.
$membersOf = @{}
foreach ($component in $components) { $membersOf[$component.id] = [System.Collections.Generic.List[object]]::new() }
foreach ($entry in $entries) {
  foreach ($component in $components) {
    if ($entry.path -eq $component.path -or $entry.path.StartsWith($component.path.TrimEnd('/') + "/")) {
      $membersOf[$component.id].Add($entry)
    }
  }
}

$componentRows = foreach ($component in $components) {
  $members = $membersOf[$component.id]
  if ($members.Count -eq 0) {
    throw "Required installer component is empty: $($component.id)"
  }
  $aggregate = [Text.StringBuilder]::new()
  $total = [int64]0
  for ($i = 0; $i -lt $members.Count; $i++) {
    if ($i -gt 0) { [void]$aggregate.Append("`n") }
    [void]$aggregate.Append("$($members[$i].sha256)  $($members[$i].path)")
    $total += [int64]$members[$i].bytes
  }
  $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($aggregate.ToString()))
  [ordered]@{
    id = $component.id
    required = $component.required
    relativePath = $component.path
    fileCount = $members.Count
    bytes = $total
    sha256Manifest = ([BitConverter]::ToString($digest) -replace '-','').ToLowerInvariant()
  }
}

$releaseSourcePath = Join-Path $root "release-source.json"
$releaseSource = if (Test-Path -LiteralPath $releaseSourcePath -PathType Leaf) {
  Get-Content -Raw -LiteralPath $releaseSourcePath | ConvertFrom-Json
} else {
  $null
}
$applicationVersion = if ($releaseSource -and $releaseSource.applicationVersion) {
  [string]$releaseSource.applicationVersion
} else {
  "UNKNOWN"
}

$lock = [ordered]@{
  schemaVersion = 4
  status = "RELEASE_CANDIDATE_LOCK"
  applicationVersion = $applicationVersion
  target = "windows-x86_64"
  generatedAt = (Get-Date).ToUniversalTime().ToString("o")
  sourceCommit = if ($env:GITHUB_SHA) { $env:GITHUB_SHA } else { "LOCAL_BUILD" }
  sourceRepository = "michaleiatrak-star/Lex-Machina"
  networkRequiredAtInstall = $NetworkRequiredAtInstall
  runtimeNetworkRequiredAfterBootstrap = $false
  optionalNetworkActionsAfterInstall = @(
    "LOCAL_AI_PROVISIONING",
    "LOCAL_AI_WEB_RESEARCH",
    "ACCOUNT_SESSION_CLIENT_PROVISIONING",
    "APPLICATION_UPDATE",
    "SKILL_UPDATE"
  )
  expectedUserActionAfterInstall = "PROVIDER_API_KEY_OR_OPTIONAL_LOCAL_AI_SETUP"
  localAi = [ordered]@{
    requiredForApplicationHealth = $false
    delivery = "USER_INITIATED_AFTER_INSTALL"
    installRoot = "%LOCALAPPDATA%\LexMachina\local-ai"
  }
  systemPrerequisites = @("webview2", "visual-cpp-runtime")
  components = @($componentRows)
  files = @($entries)
}

$json = $lock | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($Output, $json + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
if ($cachePath) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cachePath) | Out-Null
  [IO.File]::WriteAllLines($cachePath, $cacheRows.ToArray(), [Text.UTF8Encoding]::new($false))
}
Write-Host "Component lock: $Output ($($entries.Count) files, $reused hashes reused)"
