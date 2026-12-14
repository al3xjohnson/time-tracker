Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetDatablockOptimize on
CRCCheck force
Name "Clockstitch"
OutFile "unsigned-setup.exe"
BrandingText "Clockstitch ${VERSION}"
InstallDir "$LOCALAPPDATA\Programs\Clockstitch Time Tracker"
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Clockstitch"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Clockstitch Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Clockstitch contributors"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "Sections.nsh"
!include "x64.nsh"
!include "WordFunc.nsh"
!include "payload.nsh"
!define REMOVE_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TandemTimeTracker"
!define MUI_ICON "mark.ico"
!define MUI_UNICON "mark.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_WELCOMEPAGE_TITLE "Install Clockstitch"
!define MUI_WELCOMEPAGE_TEXT "Track time on this computer. Setup installs Clockstitch for your Windows account and adds a Start menu shortcut. Choose whether to add a desktop shortcut.$\r$\n$\r$\nIf Clockstitch is open, quit it from the system tray before continuing.$\r$\n$\r$\nYour time entries and local backups stay in place."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Clockstitch is ready"
!define MUI_FINISHPAGE_TEXT "You can open Clockstitch from the Start menu or your desktop. Manage local backups in Settings."
!define MUI_FINISHPAGE_RUN "$INSTDIR\App\Clockstitch.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Clockstitch"
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Quit Clockstitch from the system tray, then choose Uninstall to remove the app and shortcuts. Your projects, time entries and backups will stay on this computer."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!uninstfinalize 'node "${SIGNER}" "%1"' = 0

Var Arch
Var Mutex
!macro InstallPath
  ; Use only the two fixed per-user destinations. A marked Tandem install
  ; must be replaced in place, including an interrupted previous upgrade.
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Clockstitch Time Tracker"
  ${If} ${FileExists} "$LOCALAPPDATA\Programs\Tandem Time Tracker\App\tandem-install.id"
  ${OrIf} ${FileExists} "$LOCALAPPDATA\Programs\Tandem Time Tracker\Previous\tandem-install.id"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Tandem Time Tracker"
  ${EndIf}
!macroend

!macro Init
  SetShellVarContext current
  SetRegView 64
  !insertmacro InstallPath
  System::Call 'kernel32::CreateMutexW(p0,i0,w"Local\TandemTimeTrackerSetup")p.r0 ?e'
  Pop $1
  StrCpy $Mutex $0
  ${If} $Mutex = 0
  ${OrIf} $1 = 183
    MessageBox MB_ICONSTOP|MB_OK "Another Clockstitch setup is running." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend

Function un.onInit
  !insertmacro Init
FunctionEnd

; An open executable cannot be opened for writing. Leave running apps alone.
!macro RequireClosed
  retryClose:
    StrCpy $2 "$INSTDIR\App\Clockstitch.exe"
    ${IfNot} ${FileExists} "$2"
      StrCpy $2 "$INSTDIR\App\Tandem.exe"
    ${EndIf}
    IfFileExists "$2" 0 appClosed
    ClearErrors
    FileOpen $0 "$2" a
    IfErrors stillOpen
    FileClose $0
    Goto appClosed
  stillOpen:
    MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "Quit Clockstitch from the system tray and close any open connector sessions, then choose Retry." /SD IDCANCEL IDRETRY retryClose
    SetErrorLevel 1
    Abort
  appClosed:
!macroend

; Only touch the installed files we own. Never delete an arbitrary directory tree.
!macro ClearKnown folder
  ${If} ${FileExists} "${folder}\tandem-install.id"
    !insertmacro RemovePayload "${folder}"
  ${EndIf}
!macroend

Section "Clockstitch"
  SectionIn RO
  ; Use the same fixed path even if /D was passed on the command line.
  !insertmacro InstallPath
  SetOutPath "$INSTDIR"
  ; Recover if a previous install was interrupted during the directory swap.
  IfFileExists "$INSTDIR\App\*.*" checkExisting
  IfFileExists "$INSTDIR\Previous\tandem-install.id" 0 checkExisting
  ClearErrors
  Rename "$INSTDIR\Previous" "$INSTDIR\App"
  IfErrors installFailed
  checkExisting:
  IfFileExists "$INSTDIR\App\*.*" 0 ready
  IfFileExists "$INSTDIR\App\tandem-install.id" ready installFailed
  ready:
  !insertmacro RequireClosed
  !insertmacro ClearKnown "$INSTDIR\Previous"
  IfFileExists "$INSTDIR\Previous\*.*" installFailed
  !insertmacro ClearKnown "$INSTDIR\Staging\$Arch"
  IfFileExists "$INSTDIR\Staging\$Arch\*.*" installFailed

  ClearErrors
  SetOverwrite on
  ${If} $Arch == "arm64"
    SetOutPath "$INSTDIR\Staging\arm64"
    File "tandem-install.id"
    File /r "arm64\*"
  ${Else}
    SetOutPath "$INSTDIR\Staging\x64"
    File "tandem-install.id"
    File /r "x64\*"
  ${EndIf}
  WriteUninstaller "$INSTDIR\Staging\$Arch\Uninstall Clockstitch.exe"
  IfErrors installFailed
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\Staging\$Arch\Clockstitch.exe" 0 installFailed
  IfFileExists "$INSTDIR\Staging\$Arch\resources\app.asar" 0 installFailed
  IfFileExists "$INSTDIR\Staging\$Arch\Uninstall Clockstitch.exe" 0 installFailed
  ClearErrors
  IfFileExists "$INSTDIR\App\tandem-install.id" 0 activate
  Rename "$INSTDIR\App" "$INSTDIR\Previous"
  IfErrors installFailed
  activate:
  Rename "$INSTDIR\Staging\$Arch" "$INSTDIR\App"
  IfErrors rollback

  ClearErrors
  SetOutPath "$INSTDIR\App"
  CreateShortCut "$SMPROGRAMS\Clockstitch.lnk" "$INSTDIR\App\Clockstitch.exe"

  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayName" "Clockstitch"
  WriteRegStr HKCU "${REMOVE_KEY}" "Publisher" "Clockstitch"
  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayIcon" "$INSTDIR\App\Clockstitch.exe"
  WriteRegStr HKCU "${REMOVE_KEY}" "InstallLocation" "$INSTDIR\App"
  WriteRegStr HKCU "${REMOVE_KEY}" "UninstallString" '"$INSTDIR\App\Uninstall Clockstitch.exe"'
  WriteRegStr HKCU "${REMOVE_KEY}" "QuietUninstallString" '"$INSTDIR\App\Uninstall Clockstitch.exe" /S'
  WriteRegStr HKCU "${REMOVE_KEY}" "URLInfoAbout" "https://github.com/clockstitch/clockstitch"
  ${GetSize} "$INSTDIR\App" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${REMOVE_KEY}" "EstimatedSize" $0
  WriteRegDWORD HKCU "${REMOVE_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REMOVE_KEY}" "NoRepair" 1
  IfErrors registrationFailed
  ${If} ${FileExists} "$INSTDIR\Previous\Tandem.exe"
    Delete "$SMPROGRAMS\Tandem.lnk"
    Delete "$DESKTOP\Tandem.lnk"
  ${EndIf}
  !insertmacro ClearKnown "$INSTDIR\Previous"
  RMDir "$INSTDIR\Staging"
  Goto done

  registrationFailed:
    MessageBox MB_ICONSTOP|MB_OK "Clockstitch was installed but Windows could not create all shortcuts or uninstall settings. Run setup again to repair them." /SD IDOK
    SetErrorLevel 1
    Abort
  rollback:
    IfFileExists "$INSTDIR\Previous\tandem-install.id" 0 installFailed
    Rename "$INSTDIR\Previous" "$INSTDIR\App"
  installFailed:
    MessageBox MB_ICONSTOP|MB_OK "Setup could not complete. Check available space, close Clockstitch, and retry. Your recorded time and backups are unchanged." /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd

Section "Create desktop shortcut" DesktopShortcut
  CreateShortCut "$DESKTOP\Clockstitch.lnk" "$INSTDIR\App\Clockstitch.exe"
SectionEnd

Function .onInit
  !insertmacro Init
  ${If} ${IsNativeARM64}
    StrCpy $Arch "arm64"
  ${ElseIf} ${IsNativeAMD64}
    StrCpy $Arch "x64"
  ${Else}
    MessageBox MB_ICONSTOP|MB_OK "Clockstitch requires 64-bit Windows on Intel, AMD or ARM." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  ReadRegStr $1 HKCU "${REMOVE_KEY}" "DisplayVersion"
  ${If} $1 != ""
    ; Default to the existing choice on repair and silent updates.
    ; The components page can still opt back in on an interactive install.
    ${IfNot} ${FileExists} "$DESKTOP\Clockstitch.lnk"
    ${AndIfNot} ${FileExists} "$DESKTOP\Tandem.lnk"
      !insertmacro UnselectSection ${DesktopShortcut}
    ${EndIf}
    ${VersionCompare} "$1" "${VERSION}" $2
    ${If} $2 = 1
      MessageBox MB_ICONSTOP|MB_OK "A newer version of Clockstitch is already installed." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro InstallPath
  IfFileExists "$INSTDIR\App\tandem-install.id" 0 uninstallFailed
  !insertmacro RequireClosed
  SetOutPath "$TEMP"
  !insertmacro ClearKnown "$INSTDIR\App"
  IfFileExists "$INSTDIR\App\Clockstitch.exe" uninstallFailed
  !insertmacro ClearKnown "$INSTDIR\Previous"
  Delete "$SMPROGRAMS\Clockstitch.lnk"
  Delete "$DESKTOP\Clockstitch.lnk"
  DeleteRegKey HKCU "${REMOVE_KEY}"
  RMDir "$INSTDIR\Staging"
  RMDir "$INSTDIR"
  Goto removed
  uninstallFailed:
    MessageBox MB_ICONSTOP|MB_OK "Clockstitch could not be removed. Close the app and try again." /SD IDOK
    SetErrorLevel 1
    Abort
  removed:
SectionEnd
