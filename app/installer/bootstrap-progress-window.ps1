param([string]$StatusPath, [int]$OwnerPid)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object Windows.Forms.Form
$form.Text = "Instalacja Lex Machina"
$form.ClientSize = New-Object Drawing.Size(540, 220)
$form.StartPosition = "CenterScreen"
$form.FormBorderStyle = "FixedDialog"
# Minimize only (report 2026-12-11: the window stayed above every other application during the
# whole stage). Closing it does not stop the installation, so the close button only minimizes.
$form.ControlBox = $true
$form.MinimizeBox = $true
$form.MaximizeBox = $false
# Above the installer's window when it appears, which stays in front otherwise; then an ordinary
# window the user can put behind others.
$form.TopMost = $true
$form.ShowInTaskbar = $true
$script:shownAt = $null
$script:allowClose = $false
$form.Add_FormClosing({
  param($sender, $e)
  if (-not $script:allowClose -and $e.CloseReason -eq [Windows.Forms.CloseReason]::UserClosing) {
    $e.Cancel = $true
    $form.WindowState = [Windows.Forms.FormWindowState]::Minimized
  }
})
# The installer starts this process hidden; Windows applies that to the process's first ShowWindow,
# which would leave the form invisible. Consume it before the form shows, then keep it visible.
$native = $null
try {
  $native = Add-Type -PassThru -Name LexProgressWindow -Namespace LexInstaller -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
'@
} catch { $native = $null }
$form.Add_HandleCreated({ if ($native) { [void]$native::ShowWindow($form.Handle, 0) } })
function Show-ProgressWindow {
  if ($native -and -not $native::IsWindowVisible($form.Handle)) {
    [void]$native::ShowWindow($form.Handle, 1)
    [void]$native::SetForegroundWindow($form.Handle)
  }
}
$form.Add_Shown({ Show-ProgressWindow; $form.Activate(); $script:shownAt = [DateTime]::UtcNow })
$stage = New-Object Windows.Forms.Label
$stage.SetBounds(24, 16, 490, 26)
$stage.Font = New-Object Drawing.Font("Segoe UI", 12, [Drawing.FontStyle]::Bold)
$stage.Text = ""
$label = New-Object Windows.Forms.Label
$label.SetBounds(24, 48, 490, 40)
$label.Text = "Sprawdzanie potrzebnych narzędzi…"
$label.Font = New-Object Drawing.Font("Segoe UI", 10)
$bar = New-Object Windows.Forms.ProgressBar
$bar.SetBounds(24, 96, 490, 22)
$bar.Style = "Marquee"
$bar.Maximum = 1000
$hint = New-Object Windows.Forms.Label
$hint.SetBounds(24, 130, 490, 70)
$hint.Text = "Pierwsze przygotowanie może potrwać kilka minut. Gotowe narzędzia zostaną zachowane."
$form.Controls.AddRange(@($stage, $label, $bar, $hint))
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 300
$timer.Add_Tick({
  if (-not (Get-Process -Id $OwnerPid -ErrorAction SilentlyContinue)) { $script:allowClose = $true; $form.Close(); return }
  Show-ProgressWindow
  if ($form.TopMost -and $script:shownAt -and ([DateTime]::UtcNow - $script:shownAt).TotalSeconds -ge 3) { $form.TopMost = $false }
  try {
    $state = Get-Content -Raw -Encoding UTF8 -LiteralPath $StatusPath | ConvertFrom-Json
    $label.Text = $state.text
    if ($state.stage) { $stage.Text = $state.stage }
    if ($state.done) { $script:allowClose = $true; $form.Close(); return }
    if ($state.percent -ne $null -and $state.percent -ge 0) {
      # A stage with known shares: the bar shows the stage's whole progress.
      $bar.Style = "Continuous"
      $bar.Value = [Math]::Min(1000, [int](10 * $state.percent))
      $hint.Text = "{0:N0}% tego etapu" -f [Math]::Floor($state.percent)
    } elseif ($state.total -gt 0) {
      $bar.Style = "Continuous"
      $bar.Value = [Math]::Min(1000, [int](1000 * $state.received / $state.total))
      $hint.Text = "Pobrano {0:N1} z {1:N1} MB" -f ($state.received / 1MB), ($state.total / 1MB)
    } else {
      $bar.Style = "Marquee"
      $hint.Text = if ($state.received -gt 0) { "Pobrano {0:N1} MB" -f ($state.received / 1MB) } else { "Trwa przygotowanie. To okno zamknie się automatycznie." }
    }
  } catch { } # Atomic replacement can briefly make the status unavailable.
})
try { $timer.Start(); [void]$form.ShowDialog() } finally { $timer.Dispose(); $form.Dispose() }
