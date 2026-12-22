; Windows' Send to menu gets AirVite: files sent to it open its chat picker. Taken away again on uninstall.
!macro customInstall
  CreateShortCut "$APPDATA\Microsoft\Windows\SendTo\${PRODUCT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
!macroend

!macro customUnInstall
  Delete "$APPDATA\Microsoft\Windows\SendTo\${PRODUCT_NAME}.lnk"
!macroend
