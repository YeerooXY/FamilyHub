# Builds FamilyHub-Setup-<version>.exe from the published Windows folder (run scripts/build-native-app.ps1 -Platform Windows first).
param([string]$SourceDirectory, [string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
[xml]$project = Get-Content -LiteralPath (Join-Path $repo 'clients/FamilyHub.App/FamilyHub.App.csproj')
$version = ([string](@($project.Project.PropertyGroup.ApplicationDisplayVersion | Where-Object { $_ })[0])).Trim()
if (-not $SourceDirectory) { $SourceDirectory = Join-Path $repo '.local/artifacts/native/windows' }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $repo ('.local/artifacts/releases/v' + $version) }
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Install Inno Setup first: winget install JRSoftware.InnoSetup' }
if (-not (Test-Path -LiteralPath (Join-Path $SourceDirectory 'FamilyHub.App.exe'))) { throw "No published app in $SourceDirectory" }
& $iscc "/DAppVersion=$version" "/DSourceDir=$((Resolve-Path $SourceDirectory).Path)" "/DOutputDir=$((Resolve-Path $OutputDirectory).Path)" (Join-Path $repo 'installer/FamilyHub.iss')
if ($LASTEXITCODE) { throw 'Inno Setup failed.' }
Write-Output ("Installer: " + (Join-Path $OutputDirectory "FamilyHub-Setup-$version.exe"))
