$ErrorActionPreference = "Stop"

$hooks = Join-Path $PSScriptRoot "..\lex-desktop\src-tauri\windows\hooks.nsh"
$hooks = [IO.Path]::GetFullPath($hooks)
if (-not (Test-Path -LiteralPath $hooks -PathType Leaf)) {
  throw "NSIS_HOOK_CONTRACT_FILE_MISSING"
}

$content = Get-Content -Raw -LiteralPath $hooks
$match = [regex]::Match(
  $content,
  '(?s)!macro NSIS_HOOK_PREINSTALL(?<body>.*?)!macroend'
)
if (-not $match.Success) {
  throw "NSIS_HOOK_CONTRACT_PREINSTALL_MISSING"
}

$body = $match.Groups["body"].Value
if ($body -notmatch 'SetOutPath\s+"\$PLUGINSDIR"') {
  throw "NSIS_HOOK_CONTRACT_PLUGIN_STAGING_MISSING"
}

$pluginIndex = $body.LastIndexOf('SetOutPath "$PLUGINSDIR"')
$installIndex = $body.LastIndexOf('SetOutPath "$INSTDIR"')
if (
  $pluginIndex -lt 0 -or
  $installIndex -lt 0 -or
  $installIndex -le $pluginIndex
) {
  throw "NSIS_HOOK_CONTRACT_INSTALLDIR_NOT_RESTORED"
}

$postinstall = [regex]::Match($content, '(?s)!macro NSIS_HOOK_POSTINSTALL(?<body>.*?)!macroend').Groups["body"].Value
if ($postinstall -notmatch 'windows-online-bootstrap\.ps1"[^\r\n]+ -CoreOnly \$R6') {
  throw "NSIS_HOOK_CONTRACT_ONLINE_CORE_MODE_MISSING"
}
if ($postinstall -notmatch 'windows-offline-bundle-install\.ps1"[^\r\n]+ -BundlePath' -or
    $postinstall -match 'windows-offline-bundle-install\.ps1"[^\r\n]+ -CoreOnly') {
  throw "NSIS_HOOK_CONTRACT_OFFLINE_FULL_MODE_MISSING"
}
if ($postinstall -match 'install-container-engine|MB_YESNO|Delete "\$INSTDIR\\runtime\\component-lock\.json"') {
  throw "NSIS_HOOK_CONTRACT_OPTIONAL_PROMPT_OR_LOCK_REMOVAL"
}
if ($postinstall -notmatch 'IfSilent[^\r\n]*[\r\n]+\s+StrCpy \$R6 "-NoProgressWindow"') {
  throw "NSIS_HOOK_CONTRACT_SILENT_PROGRESS_MISSING"
}

Write-Host "NSIS payload, silent update and PREINSTALL output-directory contracts: PASS"
