; Whinchat does not use automatic updates. The NSIS updater helper copies the
; installer to this folder before running; remove only that one copy and never
; delete other files.

!macro customInstall
  IfFileExists "$LOCALAPPDATA\whinchat-updater\installer.exe" 0 whinchatUpdaterCopyMissingInstall
  Delete "$LOCALAPPDATA\whinchat-updater\installer.exe"
whinchatUpdaterCopyMissingInstall:
  RMDir "$LOCALAPPDATA\whinchat-updater"
!macroend

!macro customUnInstall
  IfFileExists "$LOCALAPPDATA\whinchat-updater\installer.exe" 0 whinchatUpdaterCopyMissingUninstall
  Delete "$LOCALAPPDATA\whinchat-updater\installer.exe"
whinchatUpdaterCopyMissingUninstall:
  RMDir "$LOCALAPPDATA\whinchat-updater"
!macroend