!define LEX_HOOK_FILE_DIR "${__FILEDIR__}"

; While a PowerShell step runs, NSIS gets no progress: its bar moves continuously (marquee) so the
; installer does not look frozen; the step's own window shows the real progress.
!macro LEX_BAR_MARQUEE ENABLE
  Push $R7
  Push $R8
  Push $R9
  FindWindow $R8 "#32770" "" $HWNDPARENT
  GetDlgItem $R9 $R8 1004
  System::Call "user32::GetWindowLongW(p R9, i -16) i .R7"
  !if ${ENABLE} == 1
    IntOp $R7 $R7 | 0x08
    System::Call "user32::SetWindowLongW(p R9, i -16, i R7)"
    SendMessage $R9 0x40A 1 30
  !else
    SendMessage $R9 0x40A 0 0
    IntOp $R7 $R7 & 0xFFFFFFF7
    System::Call "user32::SetWindowLongW(p R9, i -16, i R7)"
  !endif
  Pop $R9
  Pop $R8
  Pop $R7
!macroend

; The stage reached, kept outside $INSTDIR: a failed update is rolled back and nothing in $INSTDIR
; says any more where a silent installation stopped (user 2026-12-24: exit code 2, no cause).
!macro LEX_STAGE NAME
  Push $R9
  CreateDirectory "$LOCALAPPDATA\LexMachina"
  FileOpen $R9 "$LOCALAPPDATA\LexMachina\install-stage.log" w
  FileWrite $R9 "stage=${NAME}$\r$\n"
  FileClose $R9
  Pop $R9
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro LEX_STAGE "preinstall-check"
  SetOutPath "$PLUGINSDIR"
  File "/oname=lex-get-install-state.ps1" "${LEX_HOOK_FILE_DIR}\..\..\..\installer\get-install-state.ps1"
  File "/oname=lex-target-release-source.json" "${LEX_HOOK_FILE_DIR}\..\..\..\installer\windows-release-source.json"

  ; Offline installer, three stages each with its own bar: 1 extraction (wrapper window), 2 preparation
  ; (this installer's bar: the application files), 3 the actual installation (runtime window).
  IfFileExists "$EXEDIR\LexMachina-Offline-Runtime.zip" 0 +2
    DetailPrint "Etap 2 z 3: przygotowanie — kopiowanie plików aplikacji (pasek postępu poniżej)"
  DetailPrint "Lex Machina: rozpoznawanie stanu istniejącej instalacji..."
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\lex-get-install-state.ps1" -RuntimeRoot "$INSTDIR\runtime" -TargetManifestPath "$PLUGINSDIR\lex-target-release-source.json" -OutputPath "$PLUGINSDIR\lex-install-state.json" -ProductName "Lex Machina" -DiscoverRegisteredInstall -FailOnInstallRootMismatch -FailOnDowngrade'
  Pop $0
  Pop $1
  ${If} $0 == 24
    DetailPrint "Lex Machina: wykryto zmianę katalogu istniejącej instalacji."
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: wykryto istniejącą instalację w innym katalogu niż wybrany cel.$\r$\n$\r$\nW trybie aktualizacji/naprawy zachowaj wykrytą lokalizację programu. Jeżeli chcesz przenieść program, najpierw odinstaluj poprzednią instalację." /SD IDOK
    Abort
  ${ElseIf} $0 != 0
    DetailPrint "Lex Machina: preinstall state gate zablokował instalację (exit=$0)."
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: instalacja została zatrzymana przez kontrolę stanu.$\r$\n$1$\r$\n$\r$\nJeżeli zainstalowana wersja jest nowsza, użyj nowszego instalatora zamiast wykonywać downgrade." /SD IDOK
    Abort
  ${EndIf}
  DetailPrint "Lex Machina: stan instalacji $1"

  ; Tauri copies the main executable immediately after PREINSTALL.
  ; Restore the installer output directory after embedding probe files in
  ; $PLUGINSDIR, otherwise the main EXE would be emitted into the temporary
  ; plugin directory and disappear at installer shutdown.
  !insertmacro LEX_STAGE "application-files"
  SetOutPath "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro LEX_STAGE "runtime-files"
  ; NSIS is the single owner of the thin runtime payload. The desktop trust
  ; boundary requires an exact $INSTDIR\runtime layout, so do not rely on a
  ; second Tauri resource-mapping layer for these files.
  ;
  ; Preserve heavy bootstrap components (node/python/models) across
  ; update/repair so they can be reused after version/hash checks. Replace
  ; only the app-owned thin payload deterministically.
  RMDir /r "$INSTDIR\runtime\app"
  RMDir /r "$INSTDIR\runtime\corpus"
  RMDir /r "$INSTDIR\runtime\ocr"
  RMDir /r "$INSTDIR\runtime\privacy"
  RMDir /r "$INSTDIR\runtime\storage"
  RMDir /r "$INSTDIR\runtime\bootstrap"
  RMDir /r "$INSTDIR\runtime\core-law-seed"
  Delete "$INSTDIR\runtime\lex-runtime-sidecar.exe"
  Delete "$INSTDIR\runtime\release-source.json"
  Delete "$INSTDIR\runtime\release-requirements.txt"
  Delete "$INSTDIR\runtime\npm-dependency-tree.json"
  Delete "$INSTDIR\runtime\component-lock.json"

  CreateDirectory "$INSTDIR\runtime"
  SetOutPath "$INSTDIR\runtime"
  File /r "${LEX_HOOK_FILE_DIR}\..\runtime\*"
  SetOutPath "$INSTDIR"

  ; Fail before downloading large components if the embedded thin payload is
  ; structurally incomplete.
  IfFileExists "$INSTDIR\runtime\app\dist\http\server.js" +3 0
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: instalator nie zawiera kompletnej usługi aplikacji (brak app\dist\http\server.js)." /SD IDOK
    Abort
  IfFileExists "$INSTDIR\runtime\corpus\*" +3 0
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: instalator nie zawiera korpusu skilli." /SD IDOK
    Abort
  IfFileExists "$INSTDIR\runtime\lex-runtime-sidecar.exe" +3 0
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: instalator nie zawiera natywnego modułu usługi aplikacji." /SD IDOK
    Abort

  !insertmacro LEX_STAGE "components-and-self-test"
  IfFileExists "$EXEDIR\LexMachina-Offline-Runtime.zip" lex_offline_bundle lex_online_bootstrap

lex_offline_bundle:
  DetailPrint "Etap 3 z 3: właściwa instalacja — dokładny postęp w osobnym oknie „Instalacja Lex Machina”"
  !insertmacro LEX_BAR_MARQUEE 1
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\runtime\bootstrap\bootstrap-run.ps1" -Script "$INSTDIR\runtime\bootstrap\windows-offline-bundle-install.ps1" -RuntimeRoot "$INSTDIR\runtime" -BundlePath "$EXEDIR\LexMachina-Offline-Runtime.zip"'
  !insertmacro LEX_BAR_MARQUEE 0
  Pop $0
  Pop $1
  ${If} $0 != 0
    FileOpen $2 "$INSTDIR\runtime\bootstrap-install-error.log" w
    FileWrite $2 "stage=offline-bundle$\r$\nexit=$0$\r$\noutput=$1$\r$\n"
    FileClose $2
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: instalacja lokalnej usługi aplikacji bez internetu nie powiodła się.$\r$\n$1" /SD IDOK
    Abort
  ${EndIf}
  Goto lex_runtime_selftest

lex_online_bootstrap:
  DetailPrint "Lex Machina: sprawdzanie i pobieranie potrzebnych narzędzi..."
  !insertmacro LEX_BAR_MARQUEE 1
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\runtime\bootstrap\bootstrap-run.ps1" -Script "$INSTDIR\runtime\bootstrap\windows-online-bootstrap.ps1" -RuntimeRoot "$INSTDIR\runtime"'
  !insertmacro LEX_BAR_MARQUEE 0
  Pop $0
  Pop $1
  ${If} $0 != 0
    FileOpen $2 "$INSTDIR\runtime\bootstrap-install-error.log" w
    FileWrite $2 "stage=online-bootstrap$\r$\nexit=$0$\r$\noutput=$1$\r$\n"
    FileClose $2
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: przygotowanie składników nie powiodło się.$\r$\n$1" /SD IDOK
    Abort
  ${EndIf}

lex_runtime_selftest:
  ; Silent runs (the application update, /S /UPDATE) end here: the bootstrap's payload self-test has
  ; just run lex-runtime-sidecar.exe --self-test and the update runner runs it again after this
  ; installer; nobody can answer the Docker question, and answering it "no" for the user recorded a
  ; refusal they never gave (container-engine-declined, read by the application).
  !insertmacro LEX_STAGE "completed"
  ${If} ${Silent}
    Goto lex_docker_done
  ${EndIf}
  DetailPrint "Lex Machina: sprawdzanie gotowości aplikacji..."
  !insertmacro LEX_BAR_MARQUEE 1
  nsExec::ExecToStack '"$INSTDIR\runtime\lex-runtime-sidecar.exe" --self-test'
  !insertmacro LEX_BAR_MARQUEE 0
  Pop $0
  Pop $1
  ${If} $0 != 0
    FileOpen $2 "$INSTDIR\runtime\bootstrap-install-error.log" w
    FileWrite $2 "stage=runtime-selftest$\r$\nexit=$0$\r$\noutput=$1$\r$\n"
    FileClose $2
    MessageBox MB_ICONSTOP|MB_OK "Lex Machina: lokalny self-test nie powiódł się.$\r$\n$1" /SD IDOK
    Abort
  ${EndIf}

  ; Docker Desktop for the local web search and the browser for reading pages (Chromium): asked once,
  ; installed through winget on consent; the application sets both up at its first start. Optional:
  ; a failure or a refusal never stops the installation (silent installs and updates do not ask).
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\runtime\bootstrap\install-container-engine.ps1" -Mode Check'
  Pop $0
  Pop $1
  ${If} $0 == 12
    MessageBox MB_ICONQUESTION|MB_YESNO "Lex Machina: zainstalować Docker Desktop?$\r$\n$\r$\nDocker uruchamia na tym komputerze lokalną wyszukiwarkę internetową (SearXNG) i przeglądarkę Chromium do czytania stron sądów i urzędów. Aplikacja działa także bez niego, ale wyszukuje wtedy przez serwisy zewnętrzne.$\r$\n$\r$\nInstalacja wymaga zgody administratora i może wymagać ponownego uruchomienia komputera (WSL 2). Docker Desktop jest bezpłatny dla firm do 250 osób i do 10 mln USD rocznego przychodu; większe potrzebują płatnej subskrypcji Docker." /SD IDNO IDYES lex_docker_install
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\runtime\bootstrap\install-container-engine.ps1" -Mode Decline'
    Pop $0
    Pop $1
    Goto lex_docker_done
lex_docker_install:
    DetailPrint "Lex Machina: instalacja Docker Desktop (może potrwać kilka minut)..."
    !insertmacro LEX_BAR_MARQUEE 1
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\runtime\bootstrap\install-container-engine.ps1" -Mode Install'
    !insertmacro LEX_BAR_MARQUEE 0
    Pop $0
    Pop $1
    ; The script's exit code says why (install-container-engine.ps1); every failure leaves the application working.
    StrCpy $2 "Aplikacja działa bez niego; Docker można doinstalować później w Ustawieniach (Wyszukiwarka internetowa). Szczegóły: $LOCALAPPDATA\LexMachina\container-engine-install.log"
    ${If} $0 == 0
      DetailPrint "Lex Machina: Docker Desktop zainstalowany; wyszukiwarka i przeglądarka Chromium zostaną przygotowane przy pierwszym uruchomieniu aplikacji."
    ${ElseIf} $0 == 2
      MessageBox MB_ICONINFORMATION|MB_OK "Lex Machina: Docker Desktop zainstalowany. Uruchom ponownie komputer, aby dokończyć jego instalację (WSL 2); wyszukiwarka i przeglądarka Chromium zostaną przygotowane przy pierwszym uruchomieniu aplikacji po restarcie." /SD IDOK
    ${ElseIf} $0 == 3
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Docker Desktop nie zainstalował się, bo nie udzielono zgody administratora (okno Kontrola konta użytkownika) albo instalację anulowano. $2" /SD IDOK
    ${ElseIf} $0 == 4
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Docker Desktop nie zainstalował się: wirtualizacja procesora jest wyłączona w ustawieniach BIOS/UEFI komputera (Intel VT-x albo AMD-V/SVM). Po jej włączeniu Docker można doinstalować. $2" /SD IDOK
    ${ElseIf} $0 == 5
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Docker Desktop nie zainstalował się: nie udało się pobrać instalatora (połączenie z internetem albo zapora sieciowa). $2" /SD IDOK
    ${ElseIf} $0 == 6
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Docker Desktop wymaga Windows 10 w wersji 22H2 (kompilacja 19045) albo Windows 11; ten system jest starszy. Po aktualizacji Windows Docker można doinstalować. $2" /SD IDOK
    ${ElseIf} $0 == 7
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: instalację Docker Desktop zablokowały zasady organizacji na tym komputerze; potrzebny jest administrator IT. $2" /SD IDOK
    ${ElseIf} $0 == 8
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Windows wymaga ponownego uruchomienia komputera przed instalacją Docker Desktop. Po restarcie zainstaluj go w Ustawieniach (Wyszukiwarka internetowa). Szczegóły: $LOCALAPPDATA\LexMachina\container-engine-install.log" /SD IDOK
    ${ElseIf} $0 != 10
      MessageBox MB_ICONEXCLAMATION|MB_OK "Lex Machina: Docker Desktop nie zainstalował się (kod $0). $2" /SD IDOK
    ${EndIf}
lex_docker_done:
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Usuwanie prywatnej usługi programu. Dane spraw i lokalna AI pozostają poza katalogiem aplikacji."
  RMDir /r "$INSTDIR\runtime"
!macroend
