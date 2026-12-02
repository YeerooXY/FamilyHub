; FamilyHub Music for Windows: one Setup.exe instead of a ZIP with hundreds of files.
; Installs for the current user (no administrator rights) into the same place and shape the in-app updater expects:
;   %LOCALAPPDATA%\Programs\FamilyHub Music\app\...   plus   FamilyHub Music.cmd one level up.
; Build: powershell -File scripts/build-windows-installer.ps1
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #error SourceDir is required
#endif

[Setup]
AppId={{6D1B7C4E-3F52-4B6A-9E0A-5C0F8A2D7E11}
AppName=FamilyHub Music
AppVersion={#AppVersion}
AppPublisher=FamilyHub
DefaultDirName={localappdata}\Programs\FamilyHub Music
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=FamilyHub-Setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile={#SourceDir}\FamilyHub.ico
UninstallDisplayIcon={app}\app\FamilyHub.App.exe
CloseApplications=yes
RestartApplications=no
CloseApplicationsFilter=FamilyHub.App.exe
UsePreviousAppDir=yes

[Files]
; The app lives in the "app" folder, as with the ZIP install and the in-app updater.
Source: "{#SourceDir}\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.WebView2,User Data,EBWebView"

[Run]
; Creates the shortcuts and the launcher exactly as the ZIP installer does.
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\app\Install-Windows.ps1"" -InstallDirectory ""{app}"" -NoLaunch"; Flags: runhidden waituntilterminated
Filename: "{app}\app\FamilyHub.App.exe"; Description: "Start FamilyHub Music"; WorkingDir: "{app}\app"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: files; Name: "{app}\FamilyHub Music.cmd"
Type: files; Name: "{autodesktop}\FamilyHub Music.lnk"
Type: files; Name: "{autoprograms}\FamilyHub Music.lnk"
