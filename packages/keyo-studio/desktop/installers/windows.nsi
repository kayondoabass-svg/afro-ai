Unicode true
!include "MUI2.nsh"
Name "KEYO Studio"
OutFile "${OUTPUT}"
; Per-user install: no administrator prompt, and one fixed folder.
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\KEYO Studio"
SetCompressor /SOLID lzma
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KEYOStudio"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\KEYO Studio.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall KEYO Studio.exe"
  CreateShortcut "$SMPROGRAMS\KEYO Studio.lnk" "$INSTDIR\KEYO Studio.exe"
  CreateShortcut "$DESKTOP\KEYO Studio.lnk" "$INSTDIR\KEYO Studio.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "KEYO Studio"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "KEYO Technologies"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\KEYO Studio.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall KEYO Studio.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

; Downloaded models and conversations live in the user's app data and are kept.
Section "Uninstall"
  !include "${REMOVAL}"
  Delete "$INSTDIR\Uninstall KEYO Studio.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\KEYO Studio.lnk"
  Delete "$DESKTOP\KEYO Studio.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
