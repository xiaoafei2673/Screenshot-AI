!macro customUnWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE un.skipWelcomeWhenConfirmed
  !insertmacro MUI_UNPAGE_WELCOME

  Function un.skipWelcomeWhenConfirmed
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/APPUNINSTALLCONFIRMED" $R1
    ${IfNot} ${Errors}
      Abort
    ${EndIf}
  FunctionEnd
!macroend
