#Requires -Version 5.1
<#
.SYNOPSIS
    Grove Vision Studio - Safe, Manifest-Aware Windows PowerShell Uninstaller.

.DESCRIPTION
    Cleanly removes Grove Vision Studio app-local artifacts (node_modules, dist, .venv-sscma,
    .tools\ModelAssistant, temporary build/training caches) AND only those global dependencies
    explicitly recorded in .data\install-manifest.json as installed by setup-windows.ps1.

    Pre-existing system tools (existing Python, Node.js, Git, VS Build Tools, Arduino CLI,
    existing ESP32 cores/libraries) that were NOT recorded in .data\install-manifest.json are
    strictly protected and will never be uninstalled.

    User data (.env, .data\projects, .data\studio.db) is preserved by default unless -RemoveData
    is explicitly passed and confirmed.

.PARAMETER DryRun
    Show what would be removed and what is protected without modifying anything.

.PARAMETER AppOnly
    Only remove app-local directories inside this repository; leave all manifest-tracked global
    packages (winget / Arduino cores & libraries) untouched.

.PARAMETER RemoveData
    Also prompt to remove user project data (.data\projects, .data\studio.db, and .env).

.PARAMETER Yes
    Automatically confirm removal of app-local artifacts and manifest-tracked dependencies.
    Does NOT auto-delete user data unless -RemoveData is also specified.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\uninstall-windows.ps1 -DryRun

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\uninstall-windows.ps1
#>

[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$AppOnly,
    [switch]$RemoveData,
    [switch]$Yes
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ScriptDir) { $ScriptDir = (Get-Location).Path }

$AppDir = $ScriptDir
if (-not (Test-Path (Join-Path $AppDir 'package.json')) -or -not (Test-Path (Join-Path $AppDir 'server.ts'))) {
    if ((Test-Path (Join-Path (Get-Location).Path 'package.json')) -and (Test-Path (Join-Path (Get-Location).Path 'server.ts'))) {
        $AppDir = (Get-Location).Path
    }
}

$DataDir      = Join-Path $AppDir '.data'
$ManifestFile = Join-Path $DataDir 'install-manifest.json'
$Timestamp    = Get-Date -Format 'yyyyMMdd-HHmmss'

# Keep log outside .data when -RemoveData is requested so the log survives cleanup.
if ($RemoveData) {
    $LogDir = Join-Path $env:TEMP 'grove-vision-studio-logs'
} else {
    $LogDir = Join-Path $DataDir 'logs'
}
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

$LogFile        = Join-Path $LogDir "uninstall-windows-$Timestamp.log"
$TranscriptFile = Join-Path $LogDir "uninstall-windows-$Timestamp-transcript.log"
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:Results = New-Object System.Collections.Generic.List[object]
$script:TranscriptStarted = $false

function Redact-Text {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $Text }
    $r = $Text
    $r = [regex]::Replace($r, '(?i)(GEMINI_API_KEY|API_KEY|RUSTFS_SECRET_KEY|RUSTFS_ACCESS_KEY|NGROK_AUTHTOKEN|PASSWORD|PASSCODE|SECRET|TOKEN)\s*([=:])\s*([^\s"'']+|"[^"]*"|''[^'']*'')', '$1$2[REDACTED]')
    $r = [regex]::Replace($r, '(?i)(Bearer\s+)[A-Za-z0-9\-._~+/]+=*', '$1[REDACTED]')
    $r = [regex]::Replace($r, 'AIza[0-9A-Za-z\-_]{20,}', '[REDACTED_KEY]')
    return $r
}

function Append-LogLine {
    param([string]$Line)
    try {
        [System.IO.File]::AppendAllText($LogFile, $Line + [Environment]::NewLine, $script:Utf8NoBom)
    } catch { }
}

function Write-Log {
    param(
        [ValidateSet('INFO', 'OK', 'WARN', 'ERROR', 'STEP', 'PROTECT', 'DRYRUN', 'CMD')]
        [string]$Level = 'INFO',
        [string]$Message
    )
    $safe = Redact-Text -Text $Message
    $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'
    $line = "[$ts] [$($Level.PadRight(7))] $safe"
    Append-LogLine -Line $line

    switch ($Level) {
        'OK'      { Write-Host $line -ForegroundColor Green }
        'WARN'    { Write-Host $line -ForegroundColor Yellow }
        'ERROR'   { Write-Host $line -ForegroundColor Red }
        'PROTECT' { Write-Host $line -ForegroundColor Cyan }
        'DRYRUN'  { Write-Host $line -ForegroundColor Magenta }
        'STEP'    { Write-Host "`n=== $safe ===" -ForegroundColor Cyan }
        'CMD'     { Write-Host "  > $safe" -ForegroundColor DarkGray }
        default   { Write-Host $line -ForegroundColor Gray }
    }
}

function Add-Result {
    param(
        [string]$Item,
        [ValidateSet('REMOVED', 'DRYRUN', 'KEPT', 'PROTECTED', 'MISSING', 'FAILED')]
        [string]$Status,
        [string]$Details
    )
    $script:Results.Add([PSCustomObject]@{
        Item    = $Item
        Status  = $Status
        Details = $Details
    }) | Out-Null
}

function Confirm-Removal {
    param(
        [string]$ItemName,
        [string]$Target,
        [string]$Reason,
        [switch]$IsUserData
    )
    Write-Host ''
    $tag = if ($IsUserData) { '[USER DATA]' } else { '[Uninstall Candidate]' }
    $color = if ($IsUserData) { 'Red' } else { 'Yellow' }
    Write-Host "  $tag $ItemName" -ForegroundColor $color
    Write-Host "  Target : $Target" -ForegroundColor White
    Write-Host "  Detail : $Reason" -ForegroundColor DarkGray

    if ($DryRun) {
        Write-Log -Level 'DRYRUN' -Message "Would remove: $ItemName ($Target)"
        return $false
    }

    if ($Yes -and -not $IsUserData) {
        Write-Log -Level 'INFO' -Message "Auto-confirmed (-Yes) removal of: $ItemName"
        return $true
    }

    if ([Environment]::UserInteractive -eq $false) {
        Write-Log -Level 'WARN' -Message "Non-interactive session; keeping: $ItemName"
        return $false
    }

    while ($true) {
        $promptText = if ($IsUserData) { "  PERMANENTLY DELETE '$ItemName'? [y/N]" } else { "  Remove '$ItemName'? [y/N]" }
        $reply = Read-Host $promptText
        if ([string]::IsNullOrWhiteSpace($reply) -or $reply -match '^(n|no)$') {
            Write-Log -Level 'INFO' -Message "User kept: $ItemName"
            return $false
        }
        if ($reply -match '^(y|yes)$') {
            Write-Log -Level 'INFO' -Message "User confirmed removal of: $ItemName"
            return $true
        }
        Write-Host "  Please type 'y' to remove or 'n' (default) to keep." -ForegroundColor DarkYellow
    }
}

function Assert-PathAllowedForRemoval {
    param(
        [Parameter(Mandatory)][string]$TargetPath,
        [Parameter(Mandatory)][string]$AllowedBase
    )
    $resolvedBase = [System.IO.Path]::GetFullPath($AllowedBase).TrimEnd('\')
    $resolvedTarget = [System.IO.Path]::GetFullPath($TargetPath).TrimEnd('\')
    if ([string]::IsNullOrWhiteSpace($resolvedTarget) -or $resolvedTarget.Length -le 4) {
        throw "Refusing to remove unsafe root path: $resolvedTarget"
    }
    if ($resolvedTarget -ieq $resolvedBase) {
        throw "Refusing to remove base directory itself: $resolvedTarget"
    }
    if (-not $resolvedTarget.StartsWith($resolvedBase + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Path confinement violation: $resolvedTarget is outside $resolvedBase"
    }
}

function Invoke-LoggedCommand {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [switch]$AllowFailure,
        [switch]$QuietOutput
    )
    $displayArgs = ($Arguments | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }) -join ' '
    Write-Log -Level 'CMD' -Message "$FilePath $displayArgs"
    $outLines = New-Object System.Collections.Generic.List[string]
    $errLines = New-Object System.Collections.Generic.List[string]
    $prevEap = $ErrorActionPreference
    $exitCode = -1
    try {
        $ErrorActionPreference = 'Continue'
        $global:LASTEXITCODE = 0
        & $FilePath @Arguments 2>&1 | ForEach-Object {
            if ($null -eq $_) { return }
            $line = "$_"
            if ($_ -is [System.Management.Automation.ErrorRecord]) {
                $errLines.Add($line) | Out-Null
            } else {
                $outLines.Add($line) | Out-Null
            }
            $safe = Redact-Text $line
            Append-LogLine -Line ("  | " + $safe)
            if (-not $QuietOutput) {
                Write-Host ("  | " + $safe) -ForegroundColor DarkGray
            }
        }
        $lastExitVar = Get-Variable -Name LASTEXITCODE -ErrorAction SilentlyContinue
        $exitCode = if ($lastExitVar -and $null -ne $lastExitVar.Value) { [int]$lastExitVar.Value } else { 0 }
    } catch {
        $errMsg = $_.Exception.Message
        $errLines.Add($errMsg) | Out-Null
        Append-LogLine -Line ("  | [EXCEPTION] " + (Redact-Text $errMsg))
        $exitCode = -1
    } finally {
        $ErrorActionPreference = $prevEap
    }
    $res = [PSCustomObject]@{
        Success  = ($exitCode -eq 0)
        ExitCode = $exitCode
        Stdout   = ($outLines -join "`n")
        Stderr   = ($errLines -join "`n")
    }
    if (-not $res.Success -and -not $AllowFailure) {
        throw "Command failed (exit=$exitCode): $FilePath $displayArgs"
    }
    return $res
}

function Test-CommandAvailable {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    return $null -ne $cmd
}

function Find-ArduinoCli {
    $cmd = Get-Command 'arduino-cli' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        "$env:ProgramFiles\Arduino CLI\arduino-cli.exe",
        "$env:LOCALAPPDATA\Programs\Arduino CLI\arduino-cli.exe",
        "$env:USERPROFILE\bin\arduino-cli.exe",
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\arduino-cli.exe"
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c)) { return $c }
    }
    return $null
}

function Remove-UserPathEntryExact {
    param([string]$DirPath)
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return $false }
    $targetNorm = [System.IO.Path]::GetFullPath($DirPath).TrimEnd('\')
    $currentUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ([string]::IsNullOrWhiteSpace($currentUserPath)) { return $false }
    $parts = @($currentUserPath.Split(';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $kept = New-Object System.Collections.Generic.List[string]
    $removed = $false
    foreach ($p in $parts) {
        if ($p.Trim().TrimEnd('\') -ieq $targetNorm) {
            $removed = $true
        } else {
            $kept.Add($p.Trim()) | Out-Null
        }
    }
    if ($removed) {
        [Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), 'User')
    }
    return $removed
}

function Save-ManifestItems {
    param([AllowEmptyCollection()][object[]]$RemainingItems)
    if ($DryRun) { return }
    try {
        $itemsArray = @($RemainingItems)
        if ($itemsArray.Count -eq 0 -and (Test-Path -LiteralPath $ManifestFile)) {
            Remove-Item -LiteralPath $ManifestFile -Force -ErrorAction SilentlyContinue
            return
        }
        $obj = [PSCustomObject]@{
            schemaVersion = 1
            updatedAt     = (Get-Date).ToString('o')
            appDir        = $AppDir
            items         = $itemsArray
        }
        [System.IO.File]::WriteAllText($ManifestFile, ($obj | ConvertTo-Json -Depth 6), $script:Utf8NoBom)
    } catch {
        Write-Log -Level 'WARN' -Message "Failed to update install manifest: $($_.Exception.Message)"
    }
}

# ---------------------------------------------------------------------------
# Start Uninstall Pipeline
# ---------------------------------------------------------------------------
try {
    Start-Transcript -Path $TranscriptFile -Force | Out-Null
    $script:TranscriptStarted = $true
} catch { }

try {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Cyan
    Write-Host '  Grove Vision Studio - Safe Windows Uninstaller                ' -ForegroundColor Cyan
    Write-Host '================================================================' -ForegroundColor Cyan

    if (-not (Test-Path (Join-Path $AppDir 'package.json')) -or -not (Test-Path (Join-Path $AppDir 'server.ts'))) {
        throw "Could not locate Grove Vision Studio root (package.json + server.ts) at: $AppDir."
    }

    Write-Log -Level 'STEP' -Message '0. Diagnostics & Ownership Check'
    Write-Log -Level 'INFO' -Message "Project directory : $AppDir"
    Write-Log -Level 'INFO' -Message "Mode              : $(if ($DryRun) { 'DRY-RUN (no changes)' } elseif ($AppOnly) { 'App-only' } else { 'Manifest-aware interactive' })"
    Write-Log -Level 'INFO' -Message "Log file          : $LogFile"

    # Load manifest (STRICT ownership source for global dependencies)
    $manifestItems = New-Object System.Collections.Generic.List[object]
    $hasManifest = $false
    if (Test-Path -LiteralPath $ManifestFile) {
        try {
            $rawManifest = [System.IO.File]::ReadAllText($ManifestFile, $script:Utf8NoBom)
            $parsed = $rawManifest | ConvertFrom-Json
            if ($parsed -and $parsed.PSObject.Properties['items'] -and $parsed.items) {
                $hasManifest = $true
                foreach ($it in @($parsed.items)) {
                    if ($it -and $it.PSObject.Properties['installedByScript'] -and $it.installedByScript -eq $true) {
                        $manifestItems.Add($it) | Out-Null
                    }
                }
            }
        } catch {
            Write-Log -Level 'WARN' -Message "Could not parse $ManifestFile ($($_.Exception.Message)). Treating all global tools as protected."
        }
    }

    if ($hasManifest) {
        Write-Log -Level 'OK' -Message "Install manifest loaded ($($manifestItems.Count) script-installed item(s) tracked)."
    } else {
        Write-Log -Level 'WARN' -Message "No install manifest found at $ManifestFile. All global/system dependencies (Python, Node.js, Git, VS Build Tools, Arduino CLI/cores/libs) will be PROTECTED."
    }

    # Check if a server might be running on port 3000
    try {
        $listening = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listening) {
            Write-Log -Level 'WARN' -Message "Detected process PID $($listening.OwningProcess) listening on port 3000. Stop Grove Vision Studio first so node_modules / studio.db are not locked."
        }
    } catch { }

    # -----------------------------------------------------------------------
    # STEP 1: Display Protected Pre-existing / Unmanaged System Tools
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '1. Protected System Dependencies (NOT Installed by This Script)'
    $trackedIds = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($it in $manifestItems) {
        if ($it.PSObject.Properties['id'] -and $it.id) { $trackedIds.Add([string]$it.id) | Out-Null }
    }

    $knownGlobalChecks = @(
        @{ Id = 'winget:Git.Git'; Name = 'Git for Windows'; Cmd = 'git' },
        @{ Id = 'winget:OpenJS.NodeJS.LTS'; Name = 'Node.js'; Cmd = 'node' },
        @{ Id = 'winget:Python.Python.3.12'; Name = 'Python'; Cmd = 'python' },
        @{ Id = 'winget:ArduinoSA.CLI'; Name = 'Arduino CLI'; Cmd = 'arduino-cli' }
    )
    foreach ($g in $knownGlobalChecks) {
        $isPortableTracked = ($g.Id -eq 'winget:ArduinoSA.CLI' -and $trackedIds.Contains('dir:arduino-cli-portable'))
        if (-not $trackedIds.Contains($g.Id) -and -not $isPortableTracked) {
            if (Test-CommandAvailable $g.Cmd) {
                Write-Log -Level 'PROTECT' -Message "KEEPING pre-existing/unmanaged tool: $($g.Name) (not in install-manifest.json)"
                Add-Result -Item $g.Name -Status 'PROTECTED' -Details 'Not installed by setup-windows.ps1'
            }
        }
    }
    if (-not $trackedIds.Contains('winget:Microsoft.VisualStudio.2022.BuildTools')) {
        $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
        if (Test-Path -LiteralPath $vswhere) {
            Write-Log -Level 'PROTECT' -Message 'KEEPING pre-existing/unmanaged Visual Studio / C++ Build Tools.'
            Add-Result -Item 'VS C++ Build Tools' -Status 'PROTECTED' -Details 'Not installed by setup-windows.ps1'
        }
    }

    # -----------------------------------------------------------------------
    # STEP 2: Remove Manifest-Tracked Global Dependencies (Reverse Order)
    # -----------------------------------------------------------------------
    $remainingManifest = New-Object System.Collections.Generic.List[object]
    if ($AppOnly) {
        Write-Log -Level 'INFO' -Message 'Skipping global dependencies (-AppOnly specified).'
        foreach ($it in $manifestItems) { $remainingManifest.Add($it) | Out-Null }
    } elseif ($manifestItems.Count -gt 0) {
        Write-Log -Level 'STEP' -Message '2. Script-Installed Dependencies (from .data\install-manifest.json)'
        $hasWinget = Test-CommandAvailable 'winget'
        $arduinoCli = Find-ArduinoCli

        # Reverse order: libs -> core -> venv/repo -> winget/portable tools
        $priorityOrder = @{ 'arduino-lib' = 1; 'arduino-core' = 2; 'dir' = 3; 'user-path' = 4; 'winget' = 5 }
        $ordered = @($manifestItems | Sort-Object { if ($priorityOrder.ContainsKey($_.kind)) { $priorityOrder[$_.kind] } else { 9 } })

        $appDirNorm = [System.IO.Path]::GetFullPath($AppDir).TrimEnd('\')
        foreach ($item in $ordered) {
            $id     = if ($item.PSObject.Properties['id']) { [string]$item.id } else { '' }
            $kind   = if ($item.PSObject.Properties['kind']) { [string]$item.kind } else { '' }
            $name   = if ($item.PSObject.Properties['name']) { [string]$item.name } else { $id }
            $target = if ($item.PSObject.Properties['target']) { [string]$item.target } else { '' }
            $installedAt = if ($item.PSObject.Properties['installedAt'] -and $item.installedAt) { [string]$item.installedAt } else { 'unknown date' }

            # App-local dirs handled in Step 3 cleanly
            $targetNorm = ''
            if ($kind -eq 'dir' -and -not [string]::IsNullOrWhiteSpace($target)) {
                try { $targetNorm = [System.IO.Path]::GetFullPath($target).TrimEnd('\') } catch { $targetNorm = '' }
            }
            if ($kind -eq 'dir' -and $targetNorm -and ($targetNorm.StartsWith($appDirNorm + '\', [System.StringComparison]::OrdinalIgnoreCase))) {
                continue
            }

            if ($DryRun) {
                Write-Log -Level 'DRYRUN' -Message "Would prompt to uninstall [$kind]: $name ($target)"
                Add-Result -Item $name -Status 'DRYRUN' -Details "Tracked ($id)"
                $remainingManifest.Add($item) | Out-Null
                continue
            }

            $approved = Confirm-Removal -ItemName $name -Target $target -Reason "Recorded as installed by setup-windows.ps1 ($installedAt)."
            if (-not $approved) {
                Add-Result -Item $name -Status 'KEPT' -Details 'User declined'
                $remainingManifest.Add($item) | Out-Null
                continue
            }

            $ok = $false
            try {
                switch ($kind) {
                    'arduino-lib' {
                        if ($arduinoCli) {
                            $res = Invoke-LoggedCommand -FilePath $arduinoCli -Arguments @('lib', 'uninstall', $target) -AllowFailure
                            $ok = $res.Success
                        } else {
                            Write-Log -Level 'WARN' -Message "arduino-cli not found; cannot uninstall library '$target'."
                        }
                    }
                    'arduino-core' {
                        if ($arduinoCli) {
                            $res = Invoke-LoggedCommand -FilePath $arduinoCli -Arguments @('core', 'uninstall', $target) -AllowFailure
                            $ok = $res.Success
                        } else {
                            Write-Log -Level 'WARN' -Message "arduino-cli not found; cannot uninstall core '$target'."
                        }
                    }
                    'winget' {
                        if ($hasWinget) {
                            $res = Invoke-LoggedCommand -FilePath 'winget' -Arguments @('uninstall', '--id', $target, '-e', '--source', 'winget', '--accept-source-agreements') -AllowFailure
                            $ok = $res.Success
                        } else {
                            Write-Log -Level 'WARN' -Message "winget not found; cannot uninstall '$target'."
                        }
                    }
                    'dir' {
                        # Only allow exact portable Arduino CLI directory outside AppDir
                        if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
                            throw 'LOCALAPPDATA environment variable is not set; refusing to delete external directory.'
                        }
                        $allowedPortableBase = Join-Path $env:LOCALAPPDATA 'Programs'
                        Assert-PathAllowedForRemoval -TargetPath $target -AllowedBase $allowedPortableBase
                        if (Test-Path -LiteralPath $target) {
                            Remove-Item -LiteralPath $target -Recurse -Force
                        }
                        $ok = $true
                    }
                    'user-path' {
                        Remove-UserPathEntryExact -DirPath $target | Out-Null
                        $ok = $true
                    }
                }
            } catch {
                Write-Log -Level 'ERROR' -Message "Failed removing '$name': $($_.Exception.Message)"
                $ok = $false
            }

            if ($ok) {
                Write-Log -Level 'OK' -Message "Removed: $name"
                Add-Result -Item $name -Status 'REMOVED' -Details $target
            } else {
                Write-Log -Level 'WARN' -Message "Could not fully remove: $name (kept in manifest)."
                Add-Result -Item $name -Status 'FAILED' -Details $target
                $remainingManifest.Add($item) | Out-Null
            }
        }
        Save-ManifestItems -RemainingItems $remainingManifest.ToArray()
    } else {
        Write-Log -Level 'STEP' -Message '2. Script-Installed Global Dependencies'
        Write-Log -Level 'INFO' -Message 'No script-installed global dependencies recorded in install-manifest.json.'
    }

    # -----------------------------------------------------------------------
    # STEP 3: App-Local Environment & Build Artifacts (strictly inside AppDir)
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '3. App-Local Dependencies & Build Artifacts'
    $appLocalTargets = @(
        @{ Path = (Join-Path $AppDir '.venv-sscma');           Name = 'Isolated Python ML venv (.venv-sscma)';         Reason = 'App-local PyTorch + Vela virtual environment (~2-4 GB).' },
        @{ Path = (Join-Path $AppDir '.venv-tf-export');       Name = 'Isolated TF Export venv (.venv-tf-export)';     Reason = 'App-local TensorFlow + onnx2tf virtual environment (~1-2 GB).' },
        @{ Path = (Join-Path $AppDir '.tools\ModelAssistant'); Name = 'ModelAssistant SSCMA repo (.tools\ModelAssistant)'; Reason = 'App-local clone of Seeed-Studio/ModelAssistant.' },
        @{ Path = (Join-Path $AppDir '.tools');                Name = 'Empty .tools folder';                           Reason = 'Removed only if empty after ModelAssistant cleanup.'; OnlyIfEmpty = $true },
        @{ Path = (Join-Path $AppDir 'node_modules');          Name = 'Node dependencies (node_modules)';              Reason = 'App-local npm packages.' },
        @{ Path = (Join-Path $AppDir 'package-lock.json');     Name = 'Generated package-lock.json';                   Reason = 'Generated locally by npm install.' },
        @{ Path = (Join-Path $AppDir 'dist');                  Name = 'Production build output (dist)';                Reason = 'Compiled Vite frontend bundle.' },
        @{ Path = (Join-Path $DataDir 'arduino_builds');       Name = 'Temporary Arduino build cache';                 Reason = 'Scratch compilation output inside .data\arduino_builds.' },
        @{ Path = (Join-Path $DataDir 'training_runs');        Name = 'Temporary training run cache';                  Reason = 'Scratch training output inside .data\training_runs.' }
    )

    foreach ($t in $appLocalTargets) {
        $p = [string]$t.Path
        if (-not (Test-Path -LiteralPath $p)) {
            continue
        }
        $onlyIfEmpty = ($t.ContainsKey('OnlyIfEmpty') -and $t.OnlyIfEmpty -eq $true)
        if ($onlyIfEmpty) {
            $children = @(Get-ChildItem -LiteralPath $p -Force -ErrorAction SilentlyContinue)
            if ($children.Count -gt 0) { continue }
            if (-not $DryRun) {
                Assert-PathAllowedForRemoval -TargetPath $p -AllowedBase $AppDir
                Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
                Write-Log -Level 'OK' -Message "Removed empty folder: $p"
                Add-Result -Item $t.Name -Status 'REMOVED' -Details $p
            } else {
                Add-Result -Item $t.Name -Status 'DRYRUN' -Details $p
            }
            continue
        }

        if ($DryRun) {
            Write-Log -Level 'DRYRUN' -Message "Would prompt to remove app-local target: $($t.Name) ($p)"
            Add-Result -Item $t.Name -Status 'DRYRUN' -Details $p
            continue
        }

        if (Confirm-Removal -ItemName $t.Name -Target $p -Reason $t.Reason) {
            try {
                Assert-PathAllowedForRemoval -TargetPath $p -AllowedBase $AppDir
                if ((Get-Item -LiteralPath $p).PSIsContainer) {
                    Remove-Item -LiteralPath $p -Recurse -Force
                } else {
                    Remove-Item -LiteralPath $p -Force
                }
                Write-Log -Level 'OK' -Message "Removed: $p"
                Add-Result -Item $t.Name -Status 'REMOVED' -Details $p
            } catch {
                Write-Log -Level 'ERROR' -Message "Failed removing $p : $($_.Exception.Message)"
                Add-Result -Item $t.Name -Status 'FAILED' -Details $_.Exception.Message
            }
        } else {
            Add-Result -Item $t.Name -Status 'KEPT' -Details 'User declined'
        }
    }

    # -----------------------------------------------------------------------
    # STEP 4: Optional User Data Removal (-RemoveData ONLY)
    # -----------------------------------------------------------------------
    if ($RemoveData) {
        Write-Log -Level 'STEP' -Message '4. User Data (-RemoveData requested)'
        $userDataTargets = @(
            @{ Path = (Join-Path $DataDir 'projects');      Name = 'Local Project Folders (.data\projects)'; Reason = 'All saved projects, datasets, models, and firmware builds.' },
            @{ Path = (Join-Path $DataDir 'studio.db');     Name = 'SQLite database (.data\studio.db)';      Reason = 'Main project metadata database.' },
            @{ Path = (Join-Path $DataDir 'studio.db-wal'); Name = 'SQLite WAL file';                        Reason = 'SQLite journal file.' },
            @{ Path = (Join-Path $DataDir 'studio.db-shm'); Name = 'SQLite SHM file';                        Reason = 'SQLite shared memory file.' },
            @{ Path = (Join-Path $AppDir '.env');           Name = 'Environment file (.env)';                Reason = 'Local configuration and API keys.' }
        )
        foreach ($u in $userDataTargets) {
            $p = [string]$u.Path
            if (-not (Test-Path -LiteralPath $p)) { continue }
            if ($DryRun) {
                Write-Log -Level 'DRYRUN' -Message "Would prompt to delete user data: $($u.Name) ($p)"
                Add-Result -Item $u.Name -Status 'DRYRUN' -Details $p
                continue
            }
            if (Confirm-Removal -ItemName $u.Name -Target $p -Reason $u.Reason -IsUserData) {
                try {
                    Assert-PathAllowedForRemoval -TargetPath $p -AllowedBase $AppDir
                    if ((Get-Item -LiteralPath $p).PSIsContainer) {
                        Remove-Item -LiteralPath $p -Recurse -Force
                    } else {
                        Remove-Item -LiteralPath $p -Force
                    }
                    Write-Log -Level 'OK' -Message "Deleted user data: $p"
                    Add-Result -Item $u.Name -Status 'REMOVED' -Details $p
                } catch {
                    Write-Log -Level 'ERROR' -Message "Failed deleting $p : $($_.Exception.Message)"
                    Add-Result -Item $u.Name -Status 'FAILED' -Details $_.Exception.Message
                }
            } else {
                Add-Result -Item $u.Name -Status 'KEPT' -Details 'User preserved'
            }
        }
    } else {
        Write-Log -Level 'STEP' -Message '4. User Data Preserved'
        Write-Log -Level 'PROTECT' -Message 'Kept .env, .data\projects, .data\studio.db, and .data\logs. Pass -RemoveData if you want to delete them too.'
    }

    # -----------------------------------------------------------------------
    # Summary Table
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '5. Uninstall Summary'
    foreach ($row in $script:Results) {
        $color = switch ($row.Status) {
            'REMOVED'   { 'Green' }
            'DRYRUN'    { 'Magenta' }
            'PROTECTED' { 'Cyan' }
            'FAILED'    { 'Red' }
            default     { 'DarkGray' }
        }
        Write-Host ("  [{0,-9}] {1,-44} {2}" -f $row.Status, $row.Item, $row.Details) -ForegroundColor $color
    }
    Write-Log -Level 'INFO' -Message "Detailed uninstall log saved to: $LogFile"
    Write-Host ''
    Write-Host 'Note: If you uninstalled global tools, restart PowerShell to refresh PATH.' -ForegroundColor DarkGray
} catch {
    Write-Log -Level 'ERROR' -Message "UNINSTALL FAILED: $($_.Exception.Message)"
    if ($_.ScriptStackTrace) {
        Write-Log -Level 'ERROR' -Message "StackTrace:`n$($_.ScriptStackTrace)"
    }
    Write-Host ''
    Write-Host "Uninstall encountered an error. Log: $LogFile" -ForegroundColor Red
    exit 1
} finally {
    if ($script:TranscriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}
