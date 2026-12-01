param(
  [Parameter(Mandatory=$true)][string]$PayloadRoot,
  [Parameter(Mandatory=$true)][string]$Output,
  [bool]$NetworkRequiredAtInstall = $false,
  [bool]$IncludeBundledVisualCppRuntime = $true,
  [switch]$CoreOnly
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path $PayloadRoot).Path
# Python bytecode caches (__pycache__, *.pyc) are not part of the payload: Python rebuilds them, their
# content changes from run to run, and their deep paths broke the offline install on Windows
# (MAX_PATH 260 under %TEMP%: modelscope\...\__pycache__\...cpython-313.pyc).
$files = Get-ChildItem -Path $root -File -Recurse |
  Where-Object { $_.FullName -notin @((Join-Path $root "component-lock.json"), (Join-Path $root "component-lock.candidate.json")) } |
  Where-Object { -not $CoreOnly -or -not $_.FullName.StartsWith((Join-Path $root "models") + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) } |
  Where-Object { $_.FullName -notmatch '\\__pycache__\\' -and $_.Extension -ne '.pyc' } |
  Sort-Object FullName

$entries = @()
foreach ($file in $files) {
  $relative = $file.FullName.Substring($root.Length).TrimStart([char]92, [char]47) -replace '\\','/'
  $entries += [pscustomobject][ordered]@{
    path = $relative
    bytes = $file.Length
    sha256 = (Get-FileHash -Algorithm SHA256 -Path $file.FullName).Hash.ToLowerInvariant()
  }
}

$components = @(
  @{ id="node-runtime"; path="node"; required=$true },
  @{ id="python-runtime"; path="python"; required=$true },
  @{ id="lex-runtime"; path="app"; required=$true },
  @{ id="legal-corpus"; path="corpus"; required=$true },
  @{ id="runtime-sidecar"; path="lex-runtime-sidecar.exe"; required=$true }
)
if (-not $CoreOnly) {
  $components += @(
    @{ id="paddle-ocr-pl"; path="models/paddle"; required=$true },
    @{ id="stanza-pl-ner"; path="models/stanza"; required=$true }
  )
}
if ($IncludeBundledVisualCppRuntime) {
  $components += @{ id="visual-cpp-runtime"; path="prerequisites/vc_redist.x64.exe"; required=$true }
}

$componentRows = foreach ($component in $components) {
  $prefix = $component.path.TrimEnd('/') + "/"
  $members = @($entries | Where-Object {
    $_.path -eq $component.path -or $_.path.StartsWith($prefix)
  })
  if ($members.Count -eq 0) {
    throw "Required installer component is empty: $($component.id)"
  }
  $aggregateText = ($members | ForEach-Object {
    "$($_.sha256)  $($_.path)"
  }) -join "`n"
  $bytes = [Text.Encoding]::UTF8.GetBytes($aggregateText)
  $sha = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
  [ordered]@{
    id = $component.id
    required = $component.required
    relativePath = $component.path
    fileCount = $members.Count
    bytes = ($members | Measure-Object -Property bytes -Sum).Sum
    sha256Manifest = ([BitConverter]::ToString($sha) -replace '-','').ToLowerInvariant()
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
  setupTier = if ($CoreOnly) { "base" } else { "full" }
  documentToolsReady = -not $CoreOnly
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
Write-Host "Component lock: $Output ($($entries.Count) files)"
