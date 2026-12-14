Unicode true
RequestExecutionLevel user
ManifestDPIAware true
; Let Setup skip compressed files for the unused architecture.
SetCompressor lzma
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
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!define REMOVE_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClockstitchTimeTracker"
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
!define MUI_FINISHPAGE_TEXT "You can open Clockstitch from the Start menu. Manage local backups in Settings."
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
Var Updating
!macro InstallPath
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Clockstitch Time Tracker"
!macroend

!macro Init
  SetShellVarContext current
  SetRegView 64
  !insertmacro InstallPath
  System::Call 'kernel32::CreateMutexW(p0,i0,w"Local\ClockstitchTimeTrackerSetup")p.r0 ?e'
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
    IfFileExists "$INSTDIR\App\Clockstitch.exe" 0 appClosed
    ClearErrors
    FileOpen $0 "$INSTDIR\App\Clockstitch.exe" a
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
  ${If} ${FileExists} "${folder}\clockstitch-install.id"
    Delete "${folder}\Clockstitch.exe"
    ${IfNot} ${FileExists} "${folder}\Clockstitch.exe"
      !insertmacro RemoveRemainingPayload "${folder}"
    ${EndIf}
  ${EndIf}
!macroend

; Create both shortcuts with the same identity as the running app, even before
; first launch. The caller supplies the destination in $9 and checks IfErrors.
Function CreateAppLink
  ClearErrors
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ".r5"
  StrCmp $5 0 0 failed
  ${IShellLink::SetPath} $0 '("$INSTDIR\App\Clockstitch.exe").r5'
  StrCmp $5 0 0 releaseLink
  ${IShellLink::SetWorkingDirectory} $0 '("$INSTDIR\App").r5'
  StrCmp $5 0 0 releaseLink
  ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r1).r5'
  StrCmp $5 0 0 releaseLink
  System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r2'
  System::Call '*(&w64 "app.clockstitch.timetracker")p.r4'
  System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_LPWSTR},,r4)p.r3'
  ${IPropertyStore::SetValue} $1 '($2,$3).r5'
  System::Free $3
  System::Free $4
  System::Free $2
  ${IUnknown::Release} $1 ""
  StrCmp $5 0 0 releaseLink
  ; Persist the shell link and its in-memory properties together.
  ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1).r5'
  StrCmp $5 0 0 releaseLink
  ${IPersistFile::Save} $1 '("$9",1).r5'
  ${IUnknown::Release} $1 ""
  releaseLink:
  ${IUnknown::Release} $0 ""
  StrCmp $5 0 done
  failed:
    SetErrors
  done:
FunctionEnd

Section "Clockstitch"
  SectionIn RO
  ; Use the same fixed path even if /D was passed on the command line.
  !insertmacro InstallPath
  SetOutPath "$INSTDIR"
  ; Recover if a previous install was interrupted during the directory swap.
  IfFileExists "$INSTDIR\App\*.*" checkExisting
  IfFileExists "$INSTDIR\Previous\clockstitch-install.id" 0 checkExisting
  ClearErrors
  Rename "$INSTDIR\Previous" "$INSTDIR\App"
  IfErrors installFailed
  checkExisting:
  IfFileExists "$INSTDIR\App\*.*" 0 ready
  IfFileExists "$INSTDIR\App\clockstitch-install.id" ready installFailed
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
    File "clockstitch-install.id"
    File /r "arm64\*"
  ${Else}
    SetOutPath "$INSTDIR\Staging\x64"
    File "clockstitch-install.id"
    File /r "x64\*"
  ${EndIf}
  WriteUninstaller "$INSTDIR\Staging\$Arch\Uninstall Clockstitch.exe"
  IfErrors installFailed
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\Staging\$Arch\Clockstitch.exe" 0 installFailed
  IfFileExists "$INSTDIR\Staging\$Arch\resources\app.asar" 0 installFailed
  IfFileExists "$INSTDIR\Staging\$Arch\Uninstall Clockstitch.exe" 0 installFailed
  ClearErrors
  IfFileExists "$INSTDIR\App\clockstitch-install.id" 0 activate
  Rename "$INSTDIR\App" "$INSTDIR\Previous"
  IfErrors installFailed
  activate:
  Rename "$INSTDIR\Staging\$Arch" "$INSTDIR\App"
  IfErrors rollback

  ClearErrors
  SetOutPath "$INSTDIR\App"
  StrCpy $9 "$SMPROGRAMS\Clockstitch.lnk"
  Call CreateAppLink
  IfErrors registrationFailed

  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayName" "Clockstitch"
  WriteRegStr HKCU "${REMOVE_KEY}" "Publisher" "Clockstitch"
  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REMOVE_KEY}" "DisplayIcon" "$INSTDIR\App\Clockstitch.exe"
  WriteRegStr HKCU "${REMOVE_KEY}" "InstallLocation" "$INSTDIR\App"
  WriteRegStr HKCU "${REMOVE_KEY}" "UninstallString" '"$INSTDIR\App\Uninstall Clockstitch.exe"'
  WriteRegStr HKCU "${REMOVE_KEY}" "QuietUninstallString" '"$INSTDIR\App\Uninstall Clockstitch.exe" /S'
  WriteRegStr HKCU "${REMOVE_KEY}" "URLInfoAbout" "https://github.com/clockstitch/clockstitch"
  IfErrors registrationFailed
  ${GetSize} "$INSTDIR\App" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${REMOVE_KEY}" "EstimatedSize" $0
  WriteRegDWORD HKCU "${REMOVE_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REMOVE_KEY}" "NoRepair" 1
  IfErrors registrationFailed
  !insertmacro ClearKnown "$INSTDIR\Previous"
  RMDir "$INSTDIR\Staging"
  Goto done

  registrationFailed:
    MessageBox MB_ICONSTOP|MB_OK "Clockstitch was installed but Windows could not create all shortcuts or uninstall settings. Run setup again to repair them." /SD IDOK
    SetErrorLevel 1
    Abort
  rollback:
    IfFileExists "$INSTDIR\Previous\clockstitch-install.id" 0 installFailed
    Rename "$INSTDIR\Previous" "$INSTDIR\App"
  installFailed:
    MessageBox MB_ICONSTOP|MB_OK "Setup could not complete. Check available space, close Clockstitch, and retry. Your recorded time and backups are unchanged." /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd

Section "Create desktop shortcut" DesktopShortcut
  ClearErrors
  StrCpy $9 "$DESKTOP\Clockstitch.lnk"
  Call CreateAppLink
  IfErrors 0 shortcutDone
    MessageBox MB_ICONEXCLAMATION|MB_OK "Clockstitch is installed, but Windows could not create the desktop shortcut. Open Clockstitch from the Start menu." /SD IDOK
    SetErrorLevel 1
  shortcutDone:
SectionEnd

Function .onInit
  !insertmacro Init
  ; Only an explicit in-app update may relaunch. Leave ordinary /S installs alone.
  IfSilent 0 ordinaryInstall
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/CLOCKSTITCHUPDATE" $1
    IfErrors ordinaryInstall
    IfFileExists "$INSTDIR\App\clockstitch-install.id" 0 ordinaryInstall
    StrCpy $Updating 1
  ordinaryInstall:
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

Function .onInstSuccess
  StrCmp $Updating 1 0 done
  SetOutPath "$INSTDIR\App"
  Exec '"$INSTDIR\App\Clockstitch.exe"'
  done:
FunctionEnd

Function .onInstFailed
  StrCmp $Updating 1 0 done
  IfFileExists "$INSTDIR\App\clockstitch-install.id" 0 done
  SetOutPath "$INSTDIR\App"
  Exec '"$INSTDIR\App\Clockstitch.exe" --update-failed'
  done:
FunctionEnd

; A handle can allow the write probe in RequireClosed but deny deletion.
; Remove the executable first. If Windows refuses, preserve the uninstaller,
; ownership marker, app resources and registration for a later attempt.
Function un.RemoveExecutable
  StrCpy $2 50
  tryDelete:
    System::Call 'kernel32::DeleteFileW(w "$INSTDIR\App\Clockstitch.exe") i.r0 ?e'
    Pop $1
    ${If} $0 != 0
    ${OrIf} $1 = 2 ; already absent
      Return
    ${EndIf}
    ; A recently closed image or a reader can briefly hold the file.
    ${If} $1 = 32 ; sharing violation
    ${OrIf} $1 = 33 ; lock violation
    ${OrIf} $1 = 5 ; access denied, including a mapped image
      ${If} $2 > 0
        IntOp $2 $2 - 1
        Sleep 100
        Goto tryDelete
      ${EndIf}
    ${EndIf}
    MessageBox MB_ICONSTOP|MB_OK "Windows could not remove Clockstitch.exe (error $1). Close Clockstitch and try again. The app is still installed." /SD IDOK
    SetErrorLevel $1
    Abort
FunctionEnd

Section "Uninstall"
  !insertmacro InstallPath
  IfFileExists "$INSTDIR\App\clockstitch-install.id" 0 uninstallFailed
  !insertmacro RequireClosed
  SetOutPath "$TEMP"
  Call un.RemoveExecutable
  !insertmacro RemoveRemainingPayload "$INSTDIR\App"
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
