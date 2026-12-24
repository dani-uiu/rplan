; The Windows installer, made with Inno Setup (already on GitHub's Windows machines):
;   iscc /DVersion=0.2.0 assets\windows\rplan.iss
; It installs for one person, without administrator rights, in the same place and with the same
; registry entries as `rplan install` (src/install.rs): keep the two in step.

#ifndef Version
  #define Version "0.0.0"
#endif
#define Exe "{app}\rplan.exe"

[Setup]
AppId=rplan
AppName=rplan
AppVersion={#Version}
AppPublisher=rplan
AppPublisherURL=https://github.com/dani-uiu/rplan
DefaultDirName={localappdata}\Programs\rplan
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SourceDir=..\..
OutputDir=target\setup
OutputBaseFilename=rplan-windows-x64-setup
SetupIconFile=assets\rplan.ico
UninstallDisplayIcon={#Exe}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ChangesAssociations=yes
CloseApplications=yes

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[CustomMessages]
en.Open=Open rplan
es.Open=Abrir rplan
en.Kind=rplan project
es.Kind=Proyecto de rplan

[Files]
Source: "target\release\rplan.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}"
Source: "LICENSE"; DestDir: "{app}"
Source: "THIRD-PARTY-NOTICES.md"; DestDir: "{app}"

[Icons]
Name: "{userprograms}\rplan"; Filename: "{#Exe}"; Parameters: "app"

[Registry]
; The entry `rplan install` leaves in Settings > Apps: this installer has its own.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\rplan"; Flags: deletekey dontcreatekey
Root: HKCU; Subkey: "Software\Classes\rplan.project"; ValueType: string; ValueData: "{cm:Kind}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\rplan.project\DefaultIcon"; ValueType: string; ValueData: """{#Exe}"",0"
Root: HKCU; Subkey: "Software\Classes\rplan.project\shell\open\command"; ValueType: string; ValueData: """{#Exe}"" app ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\rplan.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "rplan"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\rplan.exe\SupportedTypes"; ValueType: string; ValueName: ".plan"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\rplan.exe\shell\open\command"; ValueType: string; ValueData: """{#Exe}"" app ""%1"""
Root: HKCU; Subkey: "Software\Classes\.plan\OpenWithProgids"; ValueType: string; ValueName: "rplan.project"; ValueData: ""; Flags: uninsdeletevalue
; Another program that already opens .plan files keeps doing it; rplan is then in "Open with".
Root: HKCU; Subkey: "Software\Classes\.plan"; ValueType: string; ValueData: "rplan.project"; Flags: createvalueifdoesntexist; Check: NobodyOpensPlans
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\rplan.exe"; ValueType: string; ValueData: "{#Exe}"; Flags: uninsdeletekey

[Run]
Filename: "{#Exe}"; Parameters: "app"; Description: "{cm:Open}"; Flags: nowait postinstall skipifsilent

[Code]
const Plan = 'Software\Classes\.plan';

function NobodyOpensPlans: Boolean;
var Who: String;
begin
  Result := not RegQueryStringValue(HKCU, Plan, '', Who) or (Who = '');
end;

{ Only if it's still ours. }
procedure CurUninstallStepChanged(Step: TUninstallStep);
var Who: String;
begin
  if (Step = usUninstall) and RegQueryStringValue(HKCU, Plan, '', Who) and (Who = 'rplan.project') then
    RegDeleteValue(HKCU, Plan, '');
end;
