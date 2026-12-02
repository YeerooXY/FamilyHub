param(
    [ValidateSet('Windows', 'Android')][string]$Platform = 'Windows',
    [ValidateSet('Debug', 'Release')][string]$Configuration = 'Debug',
    [string]$AndroidSdkDirectory,
    [string]$JavaSdkDirectory,
    # all (default): one APK with both 64-bit phones and 32-bit TV boxes (FamilyHub-Music.apk), so every device can update from the server
    [ValidateSet('android-arm64', 'android-arm', 'all')][string]$AndroidRuntime = 'all'
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
foreach ($extension in @('css', 'js')) {
    Copy-Item -LiteralPath (Join-Path $repo "packages/paddock-effects/effects.$extension") -Destination (Join-Path $repo "clients/FamilyHub.App/wwwroot/paddock-theme.$extension") -Force
}
$project = Join-Path $repo 'clients/FamilyHub.App/FamilyHub.App.csproj'
$output = Join-Path $repo ('.local/artifacts/native/' + $Platform.ToLowerInvariant())
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw 'Install the .NET 10 SDK and the target MAUI workload first.' }

if ($Platform -eq 'Windows') {
    $framework = 'net10.0-windows10.0.19041.0'
    $arguments = @('publish', $project, '-f', $framework, '-c', $Configuration,
        "-p:FamilyHubTargetFramework=$framework", '-p:RuntimeIdentifier=win-x64',
        '-p:WindowsPackageType=None', '-p:WindowsAppSDKSelfContained=true',
        '-p:SelfContained=true', '-o', $output)
} else {
    # Android ships Release builds only (ahead-of-time compiled, not debuggable). Debug builds ran on the JIT with
    # the debugger attached and used over 100 percent CPU on a TV box. Signed with the existing Xamarin debug key
    # so installed phones update in place; keep a backup of that keystore.
    if ($Configuration -ne 'Release') { throw 'Android builds are Release only. Use -Configuration Release.' }
    $keystore = Join-Path $env:LOCALAPPDATA 'Xamarin/Mono for Android/debug.keystore'
    if (-not (Test-Path -LiteralPath $keystore)) { throw "The signing keystore is missing: $keystore" }
    if (-not $AndroidSdkDirectory) {
        $AndroidSdkDirectory = $env:ANDROID_HOME
        if (-not $AndroidSdkDirectory) { $AndroidSdkDirectory = Join-Path ${env:ProgramFiles(x86)} 'Android/android-sdk' }
    }
    if (-not $JavaSdkDirectory) {
        $JavaSdkDirectory = $env:JAVA_HOME
        if (-not $JavaSdkDirectory) {
            $jdkRoot = Join-Path $env:ProgramFiles 'Android/openjdk'
            $JavaSdkDirectory = (Get-ChildItem -LiteralPath $jdkRoot -Directory -ErrorAction SilentlyContinue |
                Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin/javac.exe') } |
                Sort-Object Name -Descending | Select-Object -First 1).FullName
        }
    }
    if (-not $JavaSdkDirectory -or -not (Test-Path -LiteralPath (Join-Path $JavaSdkDirectory 'bin/javac.exe'))) {
        throw 'A JDK is required. Set JAVA_HOME or pass -JavaSdkDirectory.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $AndroidSdkDirectory 'platforms/android-36/android.jar'))) {
        throw 'Android SDK Platform 36 is required. Pass -AndroidSdkDirectory for the installed SDK.'
    }
    $framework = 'net10.0-android'
    $arguments = @('build', $project, '-t:SignAndroidPackage', '-f', $framework, '-c', 'Release',
        "-p:FamilyHubTargetFramework=$framework", '-p:AndroidPackageFormats=apk', '-p:EmbedAssembliesIntoApk=true',
        $(if ($AndroidRuntime -eq 'all') { '-p:FamilyHubAllAbis=true' } else { "-p:RuntimeIdentifier=$AndroidRuntime" }), '-p:RunAOTCompilation=true', '-p:AndroidEnableProfiledAot=false',
        '-p:AndroidKeyStore=true', "-p:AndroidSigningKeyStore=$keystore", '-p:AndroidSigningKeyAlias=androiddebugkey',
        '-p:AndroidSigningKeyPass=pass:android', '-p:AndroidSigningStorePass=pass:android',
        "-p:AndroidSdkDirectory=$AndroidSdkDirectory", "-p:JavaSdkDirectory=$JavaSdkDirectory")
}
& dotnet @arguments
if ($LASTEXITCODE -ne 0) { throw "The $Platform build failed with exit code $LASTEXITCODE." }
if ($Platform -eq 'Android') {
    $apkRoot = Join-Path $repo ("clients/FamilyHub.App/bin/Release/net10.0-android" + $(if ($AndroidRuntime -eq 'all') { '' } else { "/$AndroidRuntime" }))
    $apk = Get-ChildItem -LiteralPath $apkRoot -Filter '*-Signed.apk' -File | Select-Object -First 1
    if (-not $apk) { throw 'Build completed without a signed APK. Inspect the build output.' }
    New-Item -ItemType Directory -Force -Path $output | Out-Null
    Copy-Item -LiteralPath $apk.FullName -Destination (Join-Path $output $(if ($AndroidRuntime -eq 'android-arm') { 'FamilyHub-Music-tv-arm32.apk' } else { 'FamilyHub-Music.apk' }))
} elseif (-not (Test-Path -LiteralPath (Join-Path $output 'FamilyHub.App.exe'))) {
    throw 'Publish completed without FamilyHub.App.exe. Inspect the build output.'
}
Write-Output "Build artifacts: $output"
