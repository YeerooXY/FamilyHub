param(
    [Parameter(Mandatory)][string]$StageDirectory,
    [Parameter(Mandatory)][string]$InstallDirectory,
    [Parameter(Mandatory)][int]$ListenerProcessId,
    [switch]$NoRestart
)
$ErrorActionPreference = 'Stop'
$stage = (Resolve-Path -LiteralPath $StageDirectory).Path
$install = (Resolve-Path -LiteralPath $InstallDirectory).Path
$allowedStage = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FamilyHub\AppUpdates'
if (-not $stage.StartsWith($allowedStage + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected update staging directory.' }
$payload = Join-Path $stage 'extracted\FamilyHub-Music'
# Closing the app (background update) and choosing Install can both start this script on one stage. The first to finish
# removes the stage, which made the second one fail halfway with "cannot find path" and a failed rollback. Only one run
# applies; a run that finds the stage already consumed has nothing to do.
$applyLock = [System.Threading.Mutex]::new($false, 'Local\FamilyHubUpdateApply')
if (-not $applyLock.WaitOne(0)) { exit 0 }
if (-not (Test-Path -LiteralPath $payload -PathType Container)) { exit 0 }
$executable = Join-Path $install 'FamilyHub.App.exe'
if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'The installed FamilyHub executable is missing.' }
$files = @(Get-ChildItem -LiteralPath $payload -Recurse -File)
$backup = Join-Path $stage 'backup'
$installPrefix = $install.TrimEnd('\') + '\'
$installedRoot = Split-Path -Parent $install
$launcher = if ((Split-Path -Leaf $install) -eq 'app') { Join-Path $installedRoot 'FamilyHub Music.exe' }
$changed = [System.Collections.Generic.List[object]]::new()
# A closing process can hold its DLLs for a moment after it leaves the process list (also antivirus scans), so a copy
# that finds a file in use waits and retries instead of failing the whole update.
function Copy-WithRetry([string]$From, [string]$To) {
    for ($attempt = 1; ; $attempt++) {
        try { Copy-Item -LiteralPath $From -Destination $To -Force; return }
        catch [System.IO.IOException] {
            if ($attempt -ge 40) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
}
try {
    $listener = Get-Process -Id $ListenerProcessId -ErrorAction SilentlyContinue
    if ($listener -and $listener.Path -ne $executable -and -not $listener.HasExited) {
        throw 'The listener process does not match this installation.'
    }
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ($true) {
        $running = Get-Process | Where-Object {
            $path = $_.Path
            $path -and ($path.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase) -or $path -eq $launcher)
        } | Select-Object -First 1
        if (-not $running) { break }

        $remaining = 60000 - $wait.ElapsedMilliseconds
        if ($remaining -gt 0) {
            $null = $running.WaitForExit([int]$remaining)
            continue
        }

        Add-Type -AssemblyName PresentationFramework
        $choice = [System.Windows.MessageBox]::Show('Close all FamilyHub Music windows, then select Retry.', 'FamilyHub Music update', 'RetryCancel')
        if ($choice -ne 'Retry') { exit 1 }
        $wait.Restart()
    }
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($payload.Length).TrimStart('\')
        $target = [IO.Path]::GetFullPath((Join-Path $install $relative))
        if (-not $target.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'An update file escaped the application folder.' }
        $previous = Join-Path $backup $relative
        $existed = Test-Path -LiteralPath $target -PathType Leaf
        if ($existed) {
            New-Item -ItemType Directory -Path (Split-Path $previous) -Force | Out-Null
            Copy-WithRetry $target $previous
        }
        New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
        Copy-WithRetry $file.FullName $target
        $changed.Add([pscustomobject]@{ Target=$target; Previous=$previous; Existed=$existed })
    }
    if ((Split-Path -Leaf $install) -eq 'app' -and (Test-Path -LiteralPath (Join-Path $installedRoot 'FamilyHub Music.cmd'))) {
        & (Join-Path $install 'Install-Windows.ps1') -InstallDirectory $installedRoot -NoLaunch | Out-Null
    }
    # A background update installed while the app closed does not reopen it.
    if (-not $NoRestart) { Start-Process -FilePath $executable -WorkingDirectory $install }
    # The resolved stage was checked above; installed music and profiles live elsewhere.
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
} catch {
    $failure = $_.Exception.Message
    $rollbackErrors = @()
    foreach ($file in $changed) {
        try {
            if ($file.Existed) { Copy-WithRetry $file.Previous $file.Target }
            else { Remove-Item -LiteralPath $file.Target -Force }
        } catch { $rollbackErrors += $_.Exception.Message }
    }
    ($failure + "`n" + ($rollbackErrors -join "`n")) | Set-Content (Join-Path $stage 'update.log')
    Add-Type -AssemblyName PresentationFramework
    $message = if ($rollbackErrors.Count) {
        'The update failed and could not undo some file changes. Extract a fresh FamilyHub ZIP into a new folder.'
    } elseif ($changed.Count) {
        'The update failed. Changes from completed file copies were undone.'
    } else {
        'The update failed before any file copies completed.'
    }
    [System.Windows.MessageBox]::Show($message + "`n" + $failure + "`nDetails: " + (Join-Path $stage 'update.log'), 'FamilyHub update') | Out-Null
    if (-not $rollbackErrors.Count -and -not $NoRestart) { Start-Process -FilePath $executable -WorkingDirectory $install }
    exit 1
}
