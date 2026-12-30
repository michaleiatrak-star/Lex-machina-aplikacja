# An offline update over an older runtime leaves no package of the previous release in python,
# and keeps what the other folders hold beside the bundle (downloaded models). Windows PowerShell 5.1.
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot "windows-offline-bundle-install.ps1"), [ref]$null, [ref]$errors)
$copy = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq "Copy-RuntimePart" }, $true)
if (-not $copy) { throw "OFFLINE_PYTHON_SELFTEST_FUNCTION_MISSING" }
. ([scriptblock]::Create($copy.Extent.Text))

$root = Join-Path ([IO.Path]::GetTempPath()) ("lex-py-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$stage = Join-Path $root "stage"
$runtime = Join-Path $root "runtime"
function Write-TestFile([string]$path, [string]$text) {
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
  [IO.File]::WriteAllText($path, $text)
}
try {
  $packages = "python\Lib\site-packages"
  Write-TestFile (Join-Path $runtime "$packages\paddleocr-3.7.0.dist-info\METADATA") "3.7.0"
  Write-TestFile (Join-Path $runtime "$packages\paddleocr\old_module.py") "old"
  Write-TestFile (Join-Path $runtime "$packages\paddleocr\__init__.py") "old release"
  Write-TestFile (Join-Path $runtime "models\added\model.bin") "downloaded later"
  Write-TestFile (Join-Path $stage "$packages\paddleocr-3.8.0.dist-info\METADATA") "3.8.0"
  Write-TestFile (Join-Path $stage "$packages\paddleocr\__init__.py") "new"
  Write-TestFile (Join-Path $stage "models\base\model.bin") "bundle"
  Write-TestFile (Join-Path $stage "release-source.json") "{}"

  foreach ($name in @("python", "models", "release-source.json")) { Copy-RuntimePart $stage $runtime $name }

  $held = @(Get-ChildItem -LiteralPath (Join-Path $runtime $packages) -Recurse -File | ForEach-Object { $_.FullName.Substring((Join-Path $runtime $packages).Length + 1) } | Sort-Object)
  if (($held -join ";") -ne "paddleocr\__init__.py;paddleocr-3.8.0.dist-info\METADATA") { throw "OFFLINE_PYTHON_SELFTEST_OLD_PACKAGES:$($held -join ';')" }
  if ([IO.File]::ReadAllText((Join-Path $runtime "$packages\paddleocr\__init__.py")) -ne "new") { throw "OFFLINE_PYTHON_SELFTEST_NOT_REPLACED" }
  foreach ($kept in @("models\added\model.bin", "models\base\model.bin", "release-source.json")) {
    if (-not (Test-Path -LiteralPath (Join-Path $runtime $kept) -PathType Leaf)) { throw "OFFLINE_PYTHON_SELFTEST_LOST:$kept" }
  }
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
# robocopy leaves 1 ("files copied") in $LASTEXITCODE, which would become the exit code.
$global:LASTEXITCODE = 0
Write-Host "Offline python upgrade self-test: PASS (PowerShell $($PSVersionTable.PSVersion))"
