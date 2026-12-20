#Requires -Version 5.1
<#
.SYNOPSIS
    Grove Vision Studio — Safe, Interactive Windows PowerShell Setup & Verification Script.

.DESCRIPTION
    Checks all required build and runtime dependencies (Node.js >= 20, npm, Git, optional Visual Studio
    C++ Build Tools if better-sqlite3 needs native build, Arduino CLI + esp32:esp32 core + ArduinoJson
    + Seeed Arduino SSCMA + XIAO ESP32S3 smoke compile, optional Python 3.12 + ModelAssistant (SSCMA)
    + Arm Ethos-U Vela, and optional cloudflared).

    Prompts the user for explicit confirmation before installing any missing dependency, writes
    comprehensive diagnostic logs to .data\logs\install-windows-<timestamp>.log (with secrets redacted),
    runs npm install + lint + production build verification, and optionally starts the server and checks
    http://127.0.0.1:3000/api/health.

.PARAMETER Yes
    Automatically answer "Yes" to installation prompts (non-interactive mode).

.PARAMETER SkipArduino
    Skip Arduino CLI / ESP32-S3 core / library checks and installation.

.PARAMETER SkipML
    Skip Python / ModelAssistant (SSCMA) / Arm Ethos-U Vela checks and installation.

.PARAMETER SetupOnly
    Install and verify dependencies without launching the server at the end.

.PARAMETER StartServer
    Start Grove Vision Studio server after verification without prompting.

.PARAMETER Port
    HTTP port for the server (default: 3000).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -SkipML -StartServer
#>

[CmdletBinding()]
param(
    [switch]$Yes,
    [switch]$SkipArduino,
    [switch]$SkipML,
    [switch]$SetupOnly,
    [switch]$StartServer,
    [int]$Port = 3000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Ensure clean UTF-8 console output on Windows PowerShell 5.1 & PowerShell 7+
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

# ---------------------------------------------------------------------------
# Logging & Diagnostics Infrastructure
# ---------------------------------------------------------------------------
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ScriptDir) { $ScriptDir = (Get-Location).Path }

$AppDir = $ScriptDir
if (-not (Test-Path (Join-Path $AppDir 'package.json')) -or -not (Test-Path (Join-Path $AppDir 'server.ts'))) {
    if ((Test-Path (Join-Path (Get-Location).Path 'package.json')) -and (Test-Path (Join-Path (Get-Location).Path 'server.ts'))) {
        $AppDir = (Get-Location).Path
    }
}

$DataDir = Join-Path $AppDir '.data'
$LogDir  = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

$Timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$LogFile   = Join-Path $LogDir "install-windows-$Timestamp.log"
$TranscriptFile = Join-Path $LogDir "install-windows-$Timestamp-transcript.log"

$script:StepResults = New-Object System.Collections.Generic.List[object]
$script:TranscriptStarted = $false
$script:FatalError = $null

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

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
        [ValidateSet('INFO', 'OK', 'WARN', 'ERROR', 'DEBUG', 'STEP', 'CMD')]
        [string]$Level = 'INFO',
        [string]$Message
    )
    $safe = Redact-Text -Text $Message
    $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'
    $line = "[$ts] [$($Level.PadRight(5))] $safe"
    Append-LogLine -Line $line

    switch ($Level) {
        'OK'    { Write-Host $line -ForegroundColor Green }
        'WARN'  { Write-Host $line -ForegroundColor Yellow }
        'ERROR' { Write-Host $line -ForegroundColor Red }
        'STEP'  { Write-Host "`n=== $safe ===" -ForegroundColor Cyan }
        'DEBUG' { Write-Verbose $line }
        'CMD'   { Write-Host "  > $safe" -ForegroundColor DarkGray }
        default { Write-Host $line -ForegroundColor Gray }
    }
}

function Add-StepResult {
    param(
        [string]$Component,
        [ValidateSet('OK', 'INSTALLED', 'SKIPPED', 'WARN', 'FAILED')]
        [string]$Status,
        [string]$Details
    )
    $script:StepResults.Add([PSCustomObject]@{
        Component = $Component
        Status    = $Status
        Details   = $Details
    }) | Out-Null
}

function Confirm-Install {
    param(
        [string]$ItemName,
        [string]$Reason,
        [string]$Method
    )
    Write-Host ''
    Write-Host "  [Missing Dependency] $ItemName" -ForegroundColor Yellow
    Write-Host "  Why needed : $Reason" -ForegroundColor White
    Write-Host "  How install: $Method" -ForegroundColor DarkCyan

    if ($Yes) {
        Write-Log -Level 'INFO' -Message "Auto-confirmed (-Yes) install for: $ItemName"
        return $true
    }

    if ([Environment]::UserInteractive -eq $false) {
        Write-Log -Level 'WARN' -Message "Non-interactive session without -Yes; skipping install of: $ItemName"
        return $false
    }

    while ($true) {
        $reply = Read-Host "  Install '$ItemName' now? [Y/n]"
        if ([string]::IsNullOrWhiteSpace($reply) -or $reply -match '^(y|yes)$') {
            Write-Log -Level 'INFO' -Message "User approved installation of: $ItemName"
            return $true
        }
        if ($reply -match '^(n|no)$') {
            Write-Log -Level 'WARN' -Message "User declined installation of: $ItemName"
            return $false
        }
        Write-Host "  Please type 'y' to install or 'n' to skip." -ForegroundColor DarkYellow
    }
}

function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $combined    = @($machinePath, $userPath, $env:Path) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    $unique = New-Object System.Collections.Generic.List[string]
    $seen   = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in ($combined -join ';').Split(';')) {
        $trimmed = $entry.Trim()
        if ($trimmed -and $seen.Add($trimmed)) {
            $unique.Add($trimmed) | Out-Null
        }
    }
    $env:Path = $unique -join ';'
    Write-Log -Level 'DEBUG' -Message "Refreshed session PATH ($($unique.Count) entries)."
}

function Add-UserPathEntry {
    param([string]$DirPath)
    if ([string]::IsNullOrWhiteSpace($DirPath) -or -not (Test-Path $DirPath)) { return }
    $normalized = (Resolve-Path $DirPath).Path.TrimEnd('\')
    $currentUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ([string]::IsNullOrWhiteSpace($currentUserPath)) { $currentUserPath = '' }
    $parts = $currentUserPath.Split(';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    $exists = $parts | Where-Object { $_.TrimEnd('\') -ieq $normalized }
    if (-not $exists) {
        $newPath = if ($currentUserPath) { "$currentUserPath;$normalized" } else { $normalized }
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        Write-Log -Level 'OK' -Message "Added to User PATH: $normalized"
    }
    Refresh-SessionPath
}

function Invoke-LoggedCommand {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = $AppDir,
        [int]$Retries = 1,
        [int]$RetryDelaySec = 3,
        [switch]$AllowFailure,
        [switch]$QuietOutput
    )
    $attempt = 0
    while ($true) {
        $attempt++
        $displayArgs = ($Arguments | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }) -join ' '
        Write-Log -Level 'CMD' -Message "$FilePath $displayArgs (cwd=$WorkingDirectory, attempt=$attempt/$Retries)"
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $outLines = New-Object System.Collections.Generic.List[string]
        $errLines = New-Object System.Collections.Generic.List[string]

        $prevLoc = Get-Location
        $prevEap = $ErrorActionPreference
        $exitCode = -1
        try {
            Set-Location -LiteralPath $WorkingDirectory
            $ErrorActionPreference = 'Continue'
            $global:LASTEXITCODE = 0
            $output = @(& $FilePath @Arguments 2>&1)
            $lastExitVar = Get-Variable -Name LASTEXITCODE -ErrorAction SilentlyContinue
            $exitCode = if ($lastExitVar -and $null -ne $lastExitVar.Value) { [int]$lastExitVar.Value } else { 0 }
            foreach ($item in $output) {
                if ($null -eq $item) { continue }
                $line = "$item"
                if ($item -is [System.Management.Automation.ErrorRecord]) {
                    $errLines.Add($line) | Out-Null
                } else {
                    $outLines.Add($line) | Out-Null
                }
                $safeLine = Redact-Text $line
                Append-LogLine -Line ("  | " + $safeLine)
                if (-not $QuietOutput) {
                    Write-Host ("  | " + $safeLine) -ForegroundColor DarkGray
                }
            }
        } catch {
            $errMsg = $_.Exception.Message
            $errLines.Add($errMsg) | Out-Null
            Append-LogLine -Line ("  | [EXCEPTION] " + (Redact-Text $errMsg))
            $exitCode = -1
        } finally {
            $ErrorActionPreference = $prevEap
            Set-Location -LiteralPath $prevLoc
            $sw.Stop()
        }

        Write-Log -Level 'DEBUG' -Message "Command exited with code $exitCode in $([math]::Round($sw.Elapsed.TotalSeconds, 2))s"

        if ($exitCode -eq 0) {
            return [PSCustomObject]@{
                Success  = $true
                ExitCode = 0
                Stdout   = ($outLines -join "`n")
                Stderr   = ($errLines -join "`n")
                Duration = $sw.Elapsed.TotalSeconds
            }
        }

        if ($attempt -lt $Retries) {
            $delay = $RetryDelaySec * [math]::Pow(2, $attempt - 1)
            Write-Log -Level 'WARN' -Message "Attempt $attempt/$Retries failed (exit=$exitCode). Retrying in ${delay}s..."
            Start-Sleep -Seconds $delay
            continue
        }

        $result = [PSCustomObject]@{
            Success  = $false
            ExitCode = $exitCode
            Stdout   = ($outLines -join "`n")
            Stderr   = ($errLines -join "`n")
            Duration = $sw.Elapsed.TotalSeconds
        }
        if ($AllowFailure) { return $result }
        throw "Command failed (exit=$exitCode): $FilePath $displayArgs"
    }
}

function Test-CommandAvailable {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    return $null -ne $cmd
}

function Set-EnvVarIfMissingOrLinuxDefault {
    param(
        [string]$EnvPath,
        [string]$Key,
        [string]$Value
    )
    if (-not (Test-Path $EnvPath)) { return }
    # Use forward slashes for Windows paths inside .env to avoid dotenv escape bugs (\t, \n, \a)
    $envVal = $Value.Replace('\', '/').Replace('"', '')
    $lines = @(Get-Content -Path $EnvPath -Encoding UTF8)
    $found = $false
    $updated = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        if ($line -match "^\s*$([regex]::Escape($Key))\s*=\s*(.*)$") {
            $found = $true
            $existing = $Matches[1].Trim().Trim('"').Trim("'")
            if ([string]::IsNullOrWhiteSpace($existing) -or $existing -match '^(/content/|/tmp/)') {
                Write-Log -Level 'INFO' -Message "Updating .env key '$Key' for Windows path: $envVal"
                $updated.Add("$Key=`"$envVal`"") | Out-Null
            } else {
                $updated.Add($line) | Out-Null
            }
        } else {
            $updated.Add($line) | Out-Null
        }
    }
    if (-not $found) {
        $updated.Add("$Key=`"$envVal`"") | Out-Null
        Write-Log -Level 'INFO' -Message "Adding .env key '$Key' = `"$envVal`""
    }
    [System.IO.File]::WriteAllLines($EnvPath, $updated.ToArray(), $script:Utf8NoBom)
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
        if ($c -and (Test-Path $c)) { return $c }
    }
    return $null
}

function Find-PythonBin {
    $candidates = New-Object System.Collections.Generic.List[object]
    $venvPy = Join-Path $AppDir '.venv-sscma\Scripts\python.exe'
    if (Test-Path $venvPy) { $candidates.Add(@{ Exe = $venvPy; Args = @() }) | Out-Null }
    if (Test-CommandAvailable 'py') {
        $candidates.Add(@{ Exe = 'py'; Args = @('-3.12') }) | Out-Null
        $candidates.Add(@{ Exe = 'py'; Args = @('-3') }) | Out-Null
    }
    if (Test-CommandAvailable 'python') { $candidates.Add(@{ Exe = 'python'; Args = @() }) | Out-Null }
    if (Test-CommandAvailable 'python3') { $candidates.Add(@{ Exe = 'python3'; Args = @() }) | Out-Null }

    $best = $null
    foreach ($cand in $candidates) {
        $checkArgs = @($cand.Args) + @('-c', 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}|{sys.executable}")')
        $res = Invoke-LoggedCommand -FilePath $cand.Exe -Arguments $checkArgs -AllowFailure -QuietOutput
        if ($res.Success -and $res.Stdout -match '^(\d+)\.(\d+)\.(\d+)\|(.+)$') {
            $maj = [int]$Matches[1]
            $min = [int]$Matches[2]
            $ver = "$($Matches[1]).$($Matches[2]).$($Matches[3])"
            $exePath = $Matches[4].Trim()
            # Skip Windows Store stub redirects
            if ($exePath -match 'WindowsApps\\python') { continue }
            $info = [PSCustomObject]@{ Exe = $exePath; Major = $maj; Minor = $min; Version = $ver }
            if ($maj -eq 3 -and $min -ge 12) { return $info }
            if ($maj -eq 3 -and $min -ge 10 -and $null -eq $best) { $best = $info }
        }
    }
    return $best
}

function Test-VsBuildToolsInstalled {
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        $res = Invoke-LoggedCommand -FilePath $vswhere -Arguments @(
            '-latest', '-products', '*',
            '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
            '-property', 'installationPath'
        ) -AllowFailure -QuietOutput
        if ($res.Success -and -not [string]::IsNullOrWhiteSpace($res.Stdout)) {
            return $res.Stdout.Trim()
        }
    }
    return $null
}

function Write-SystemDiagnostics {
    Write-Log -Level 'STEP' -Message '0. System Diagnostics'
    $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue
    $driveRoot = [System.IO.Path]::GetPathRoot($AppDir)
    $drive = $null
    if ($driveRoot -match '^[A-Za-z]:\\?$') {
        $drive = Get-PSDrive -Name $driveRoot.Substring(0, 1) -ErrorAction SilentlyContinue
    }
    $freeGb = if ($drive) { [math]::Round($drive.Free / 1GB, 2) } else { 'unknown' }
    $ramGb  = if ($cs) { [math]::Round($cs.TotalPhysicalMemory / 1GB, 2) } else { 'unknown' }
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

    Write-Log -Level 'INFO' -Message "Project directory : $AppDir"
    Write-Log -Level 'INFO' -Message "PowerShell version: $($PSVersionTable.PSVersion) ($($PSVersionTable.PSEdition))"
    Write-Log -Level 'INFO' -Message "ExecutionPolicy   : $(Get-ExecutionPolicy)"
    Write-Log -Level 'INFO' -Message "OS                : $(if ($os) { "$($os.Caption) ($($os.Version)) [$($os.OSArchitecture)]" } else { [Environment]::OSVersion.VersionString })"
    Write-Log -Level 'INFO' -Message "Memory / Disk Free: ${ramGb} GB RAM | ${freeGb} GB free on $driveRoot"
    Write-Log -Level 'INFO' -Message "Running as Admin  : $isAdmin"
    Write-Log -Level 'INFO' -Message "Log file          : $LogFile"
    Write-Log -Level 'INFO' -Message "Transcript file   : $TranscriptFile"
    if ($drive -and ($drive.Free / 1GB) -lt 5) {
        Write-Log -Level 'WARN' -Message "Low disk space (< 5 GB). Arduino ESP32 core + Python ML packages may need 6-10 GB."
    }
}

# ---------------------------------------------------------------------------
# Main Installation Pipeline
# ---------------------------------------------------------------------------
try {
    Start-Transcript -Path $TranscriptFile -Force | Out-Null
    $script:TranscriptStarted = $true
} catch {
    Write-Log -Level 'WARN' -Message "Could not start PowerShell transcript: $($_.Exception.Message)"
}

try {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Cyan
    Write-Host '  Grove Vision Studio — Windows PowerShell Setup & Diagnostics  ' -ForegroundColor Cyan
    Write-Host '================================================================' -ForegroundColor Cyan

    if (-not (Test-Path (Join-Path $AppDir 'package.json')) -or -not (Test-Path (Join-Path $AppDir 'server.ts'))) {
        throw "Could not locate Grove Vision Studio project root (package.json + server.ts) at: $AppDir. Run this script inside the repository folder."
    }

    Write-SystemDiagnostics

    # Check winget availability
    $HasWinget = Test-CommandAvailable 'winget'
    if ($HasWinget) {
        $wgVer = (Invoke-LoggedCommand -FilePath 'winget' -Arguments @('--version') -AllowFailure -QuietOutput).Stdout.Trim()
        Write-Log -Level 'OK' -Message "winget available: $wgVer"
    } else {
        Write-Log -Level 'WARN' -Message "winget (App Installer) was not found. Automated installs require winget or manual download from official vendor websites."
    }

    # Ensure HTTPS TLS 1.2 for downloads on Windows PowerShell 5.1
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch { }

    # -----------------------------------------------------------------------
    # STEP 1: Git
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '1. Checking Git'
    if (Test-CommandAvailable 'git') {
        $gitVer = (Invoke-LoggedCommand -FilePath 'git' -Arguments @('--version') -QuietOutput).Stdout.Trim()
        Write-Log -Level 'OK' -Message "Git detected: $gitVer"
        Add-StepResult -Component 'Git' -Status 'OK' -Details $gitVer
    } else {
        if ($HasWinget -and (Confirm-Install -ItemName 'Git for Windows (Git.Git)' -Reason 'Required to install Arduino libraries from GitHub and clone Seeed-Studio/ModelAssistant (SSCMA).' -Method 'winget install --id Git.Git -e --source winget')) {
            Invoke-LoggedCommand -FilePath 'winget' -Arguments @('install', '--id', 'Git.Git', '-e', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements') -Retries 2
            Refresh-SessionPath
            if (-not (Test-CommandAvailable 'git')) {
                throw "Git installation completed, but 'git' is still not in PATH. Restart PowerShell and re-run this script."
            }
            $gitVer = (Invoke-LoggedCommand -FilePath 'git' -Arguments @('--version') -QuietOutput).Stdout.Trim()
            Write-Log -Level 'OK' -Message "Git installed and verified: $gitVer"
            Add-StepResult -Component 'Git' -Status 'INSTALLED' -Details $gitVer
        } else {
            Write-Log -Level 'WARN' -Message 'Git not installed. Some optional GitHub-based steps may fail. Download: https://git-scm.com/download/win'
            Add-StepResult -Component 'Git' -Status 'SKIPPED' -Details 'Not installed'
        }
    }

    # -----------------------------------------------------------------------
    # STEP 2: Node.js >= 20 (LTS 22) + npm
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '2. Checking Node.js (>= 20) & npm'
    $NodeOk = $false
    $NodeVerStr = ''
    if (Test-CommandAvailable 'node') {
        $NodeVerStr = (Invoke-LoggedCommand -FilePath 'node' -Arguments @('-v') -AllowFailure -QuietOutput).Stdout.Trim()
        if ($NodeVerStr -match '^v(\d+)\.') {
            $nodeMajor = [int]$Matches[1]
            if ($nodeMajor -ge 20) {
                $NodeOk = $true
            } else {
                Write-Log -Level 'WARN' -Message "Detected Node.js $NodeVerStr, but >= v20 is required for Vite 8 and tsx."
            }
        }
    }

    if ($NodeOk) {
        $npmVer = (Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('-v') -QuietOutput).Stdout.Trim()
        Write-Log -Level 'OK' -Message "Node.js $NodeVerStr | npm $npmVer"
        Add-StepResult -Component 'Node.js & npm' -Status 'OK' -Details "node $NodeVerStr / npm $npmVer"
    } else {
        if (-not $HasWinget) {
            throw "Node.js >= 20 is required and winget is unavailable. Install Node.js 22 LTS from https://nodejs.org/ and re-run."
        }
        $approved = Confirm-Install `
            -ItemName 'Node.js 22 LTS (OpenJS.NodeJS.LTS)' `
            -Reason 'Required to install packages (npm), compile the React/Vite app, and run server.ts.' `
            -Method 'winget install --id OpenJS.NodeJS.LTS -e --source winget'
        if (-not $approved) {
            throw "Node.js >= 20 is required to continue. Re-run after installing Node.js 22 LTS."
        }
        Invoke-LoggedCommand -FilePath 'winget' -Arguments @('install', '--id', 'OpenJS.NodeJS.LTS', '-e', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements') -Retries 2
        Refresh-SessionPath
        if (-not (Test-CommandAvailable 'node')) {
            throw "Node.js installation completed, but 'node' is not yet visible in PATH. Open a new PowerShell window and re-run."
        }
        $NodeVerStr = (Invoke-LoggedCommand -FilePath 'node' -Arguments @('-v') -QuietOutput).Stdout.Trim()
        $npmVer = (Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('-v') -QuietOutput).Stdout.Trim()
        Write-Log -Level 'OK' -Message "Node.js installed and verified: $NodeVerStr | npm $npmVer"
        Add-StepResult -Component 'Node.js & npm' -Status 'INSTALLED' -Details "node $NodeVerStr / npm $npmVer"
    }

    # -----------------------------------------------------------------------
    # STEP 3: Visual Studio C++ Build Tools (checked proactively / on fallback)
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '3. Checking C++ Build Tools (native fallback for better-sqlite3)'
    $vsPath = Test-VsBuildToolsInstalled
    if ($vsPath) {
        Write-Log -Level 'OK' -Message "MSVC C++ Build Tools found at: $vsPath"
        Add-StepResult -Component 'C++ Build Tools' -Status 'OK' -Details $vsPath
    } else {
        Write-Log -Level 'INFO' -Message 'MSVC C++ Build Tools not detected (not needed if prebuilt better-sqlite3 binary installs cleanly).'
        Add-StepResult -Component 'C++ Build Tools' -Status 'SKIPPED' -Details 'Prebuilt check pending'
    }

    # -----------------------------------------------------------------------
    # STEP 4: Bootstrap .env, npm install, lint, build & SQLite smoke check
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '4. Installing npm dependencies & verifying app build'
    $envPath = Join-Path $AppDir '.env'
    $envExample = Join-Path $AppDir '.env.example'
    if (-not (Test-Path $envPath) -and (Test-Path $envExample)) {
        Copy-Item -LiteralPath $envExample -Destination $envPath
        Write-Log -Level 'OK' -Message 'Created .env from .env.example (local SQLite + project folders ready; optionally set GEMINI_API_KEY).'
    } elseif (Test-Path $envPath) {
        Write-Log -Level 'INFO' -Message 'Existing .env preserved.'
    }
    New-Item -ItemType Directory -Path (Join-Path $AppDir '.data') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $AppDir '.data\projects') -Force | Out-Null

    $env:NPM_CONFIG_PRODUCTION = 'false'
    $npmRes = Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('install', '--include=dev', '--legacy-peer-deps', '--no-fund') -Retries 2 -AllowFailure
    if (-not $npmRes.Success) {
        Write-Log -Level 'WARN' -Message 'npm install failed on first attempt. Checking if native C++ build tools are needed for better-sqlite3...'
        if (($npmRes.Stdout + $npmRes.Stderr) -match 'node-gyp|MSBuild|better-sqlite3|Visual Studio|cl\.exe') {
            if (-not $vsPath -and $HasWinget -and (Confirm-Install `
                -ItemName 'Visual Studio 2022 Build Tools (Desktop C++)' `
                -Reason 'Needed to compile native Node addon better-sqlite3 on this Windows architecture.' `
                -Method 'winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"')) {
                Invoke-LoggedCommand -FilePath 'winget' -Arguments @(
                    'install', '--id', 'Microsoft.VisualStudio.2022.BuildTools', '-e', '--source', 'winget',
                    '--accept-source-agreements', '--accept-package-agreements',
                    '--override', '--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
                )
                Refresh-SessionPath
                $npmRes = Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('install', '--include=dev', '--legacy-peer-deps', '--no-fund') -Retries 2
            } else {
                throw "npm install failed due to native compilation error. Check log: $LogFile"
            }
        } else {
            throw "npm install failed (exit=$($npmRes.ExitCode)). Check log: $LogFile"
        }
    }
    Write-Log -Level 'OK' -Message 'npm install succeeded.'

    # Verify core CLI tools
    $tsxVer = (Invoke-LoggedCommand -FilePath 'npx.cmd' -Arguments @('tsx', '--version') -QuietOutput).Stdout.Trim()
    $viteVer = (Invoke-LoggedCommand -FilePath 'npx.cmd' -Arguments @('vite', '--version') -QuietOutput).Stdout.Trim()
    Write-Log -Level 'OK' -Message "Verified runtimes: tsx=$tsxVer | vite=$viteVer"

    # Run npm run lint & npm run build
    Write-Log -Level 'INFO' -Message 'Running TypeScript check (npm run lint)...'
    Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('run', 'lint')
    Write-Log -Level 'INFO' -Message 'Running production Vite build (npm run build)...'
    Invoke-LoggedCommand -FilePath 'npm.cmd' -Arguments @('run', 'build')

    $distIndex = Join-Path $AppDir 'dist\index.html'
    if (-not (Test-Path $distIndex)) {
        throw "Production build finished without creating dist\index.html."
    }

    # Verify better-sqlite3 native module loads cleanly
    Write-Log -Level 'INFO' -Message 'Verifying SQLite native addon (better-sqlite3)...'
    $sqliteCheck = Invoke-LoggedCommand -FilePath 'node' -Arguments @(
        '-e', 'const D = require("better-sqlite3"); const db = new D(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get().ok); db.close();'
    ) -AllowFailure -QuietOutput
    if (-not $sqliteCheck.Success -or $sqliteCheck.Stdout.Trim() -ne '1') {
        throw "better-sqlite3 native module check failed. See log: $LogFile"
    }
    Write-Log -Level 'OK' -Message 'better-sqlite3, TypeScript lint, and Vite dist/index.html verified.'
    Add-StepResult -Component 'App Dependencies & Build' -Status 'OK' -Details "tsx=$tsxVer, vite=$viteVer, dist OK, SQLite OK"

    # -----------------------------------------------------------------------
    # STEP 5: Arduino CLI + ESP32-S3 core + libraries + smoke compile
    # -----------------------------------------------------------------------
    $ArduinoCliPath = $null
    if ($SkipArduino) {
        Write-Log -Level 'INFO' -Message 'Skipping Arduino CLI setup (-SkipArduino specified).'
        Add-StepResult -Component 'Arduino CLI & ESP32-S3' -Status 'SKIPPED' -Details '-SkipArduino'
    } else {
        Write-Log -Level 'STEP' -Message '5. Checking Arduino CLI, ESP32-S3 Core & Seeed Arduino SSCMA'
        $ArduinoCliPath = Find-ArduinoCli
        if (-not $ArduinoCliPath) {
            $installMethod = if ($HasWinget) { 'winget install --id ArduinoSA.CLI -e --source winget' } else { 'Download official arduino-cli Windows 64-bit zip from GitHub into %LOCALAPPDATA%\Programs\Arduino CLI' }
            if (Confirm-Install `
                -ItemName 'Arduino CLI (arduino-cli.exe)' `
                -Reason 'Required to compile XIAO ESP32S3 Arduino C++17 sketches into flashable .bin firmware.' `
                -Method $installMethod) {
                if ($HasWinget) {
                    $wgRes = Invoke-LoggedCommand -FilePath 'winget' -Arguments @('install', '--id', 'ArduinoSA.CLI', '-e', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements') -Retries 2 -AllowFailure
                    Refresh-SessionPath
                    $ArduinoCliPath = Find-ArduinoCli
                    if (-not $wgRes.Success -or -not $ArduinoCliPath) {
                        Write-Log -Level 'WARN' -Message 'winget install for ArduinoSA.CLI did not locate binary; falling back to official Arduino download...'
                    }
                }
                if (-not $ArduinoCliPath) {
                    $targetDir = Join-Path $env:LOCALAPPDATA 'Programs\Arduino CLI'
                    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
                    $zipPath = Join-Path $env:TEMP 'arduino-cli-windows.zip'
                    $url = 'https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_Windows_64bit.zip'
                    Write-Log -Level 'INFO' -Message "Downloading official archive: $url"
                    Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing -TimeoutSec 120
                    Expand-Archive -Path $zipPath -DestinationPath $targetDir -Force
                    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
                    Add-UserPathEntry -DirPath $targetDir
                    $ArduinoCliPath = Find-ArduinoCli
                }
                if (-not $ArduinoCliPath) {
                    throw "arduino-cli.exe could not be located after installation. Check log: $LogFile"
                }
                Write-Log -Level 'OK' -Message "Arduino CLI installed: $ArduinoCliPath"
            } else {
                Add-StepResult -Component 'Arduino CLI & ESP32-S3' -Status 'SKIPPED' -Details 'User declined'
            }
        }

        if ($ArduinoCliPath) {
            $acliVer = (Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('version') -QuietOutput).Stdout.Trim()
            Write-Log -Level 'OK' -Message "Using Arduino CLI: $acliVer ($ArduinoCliPath)"

            # Configure ESP32 board index safely (preserve existing config if present)
            $cfgCheck = Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('config', 'dump') -AllowFailure -QuietOutput
            if (-not $cfgCheck.Success) {
                Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('config', 'init') -AllowFailure -QuietOutput | Out-Null
            }
            Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('config', 'set', 'board_manager.additional_urls', 'https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json') -QuietOutput
            Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('config', 'set', 'network.connection_timeout', '600s') -QuietOutput
            Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('config', 'set', 'library.enable_unsafe_install', 'true') -QuietOutput

            # Check esp32:esp32 core
            $coreList = (Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('core', 'list') -AllowFailure -QuietOutput).Stdout
            if ($coreList -notmatch 'esp32:esp32') {
                if (Confirm-Install `
                    -ItemName 'ESP32 Arduino Core (esp32:esp32)' `
                    -Reason 'Required to compile firmware for Seeed Studio XIAO ESP32S3.' `
                    -Method 'arduino-cli core update-index && arduino-cli core install esp32:esp32') {
                    Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('core', 'update-index') -Retries 3
                    Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('core', 'install', 'esp32:esp32') -Retries 2
                }
            } else {
                Write-Log -Level 'OK' -Message 'ESP32 core (esp32:esp32) already installed.'
            }

            # Check ArduinoJson & Seeed Arduino SSCMA libraries
            $libList = (Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('lib', 'list') -AllowFailure -QuietOutput).Stdout
            if ($libList -notmatch 'ArduinoJson') {
                if (Confirm-Install -ItemName 'ArduinoJson library' -Reason 'Required for JSON telemetry & HTTP webhook serialization in generated sketches.' -Method 'arduino-cli lib install "ArduinoJson"') {
                    Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('lib', 'install', 'ArduinoJson') -Retries 3
                }
            } else {
                Write-Log -Level 'OK' -Message 'Library ArduinoJson already installed.'
            }

            if ($libList -notmatch 'Seeed Arduino SSCMA|Seeed_Arduino_SSCMA') {
                if (Confirm-Install -ItemName 'Seeed Arduino SSCMA library' -Reason 'Required for Grove Vision AI Module V2 UART/I2C communication.' -Method 'arduino-cli lib install "Seeed Arduino SSCMA" (fallback: GitHub)') {
                    $sscmaLibRes = Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('lib', 'install', 'Seeed Arduino SSCMA') -AllowFailure
                    if (-not $sscmaLibRes.Success) {
                        Write-Log -Level 'WARN' -Message 'Registry lookup failed; installing Seeed_Arduino_SSCMA directly from GitHub...'
                        Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('lib', 'install', '--git-url', 'https://github.com/Seeed-Studio/Seeed_Arduino_SSCMA.git') -Retries 2
                    }
                }
            } else {
                Write-Log -Level 'OK' -Message 'Library Seeed Arduino SSCMA already installed.'
            }

            # Smoke-compile minimal sketch if core + library are present
            $boardDetails = Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('board', 'details', '-b', 'esp32:esp32:XIAO_ESP32S3') -AllowFailure -QuietOutput
            $libListAfter = (Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('lib', 'list') -AllowFailure -QuietOutput).Stdout
            if ($boardDetails.Success -and ($libListAfter -match 'Seeed Arduino SSCMA|Seeed_Arduino_SSCMA')) {
                Write-Log -Level 'INFO' -Message 'Running XIAO ESP32S3 smoke compile check...'
                $smokeRoot = Join-Path $env:TEMP ("gvs_smoke_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
                $smokeDir  = Join-Path $smokeRoot 'smoke_xiao'
                $smokeOut  = Join-Path $smokeRoot 'out'
                New-Item -ItemType Directory -Path $smokeDir, $smokeOut -Force | Out-Null
                try {
                    $smokeSketch = @"
#include <Arduino.h>
#include <Seeed_Arduino_SSCMA.h>
SSCMA AI;
void setup() { Serial.begin(115200); }
void loop() {}
"@
                    Set-Content -Path (Join-Path $smokeDir 'smoke_xiao.ino') -Value $smokeSketch -Encoding ASCII
                    $compRes = Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('compile', '--fqbn', 'esp32:esp32:XIAO_ESP32S3:PartitionScheme=default_8MB', '--output-dir', $smokeOut, $smokeDir) -AllowFailure -QuietOutput
                    if (-not $compRes.Success) {
                        Invoke-LoggedCommand -FilePath $ArduinoCliPath -Arguments @('compile', '--fqbn', 'esp32:esp32:XIAO_ESP32S3', '--output-dir', $smokeOut, $smokeDir)
                    }
                    $bins = @(Get-ChildItem -Path $smokeOut -Filter '*.bin' -ErrorAction SilentlyContinue)
                    if ($bins.Count -eq 0) {
                        throw 'XIAO ESP32S3 smoke compile exited 0 but generated no .bin artifacts.'
                    }
                    Write-Log -Level 'OK' -Message "XIAO ESP32S3 smoke compile passed ($($bins.Count) .bin artifact(s))."
                    Add-StepResult -Component 'Arduino CLI & ESP32-S3' -Status 'OK' -Details "$acliVer | smoke compile passed"
                } finally {
                    Remove-Item -LiteralPath $smokeRoot -Recurse -Force -ErrorAction SilentlyContinue
                }
            } else {
                Write-Log -Level 'WARN' -Message 'Arduino CLI present, but ESP32 core or Seeed Arduino SSCMA library is missing; skipped smoke compile.'
                Add-StepResult -Component 'Arduino CLI & ESP32-S3' -Status 'WARN' -Details 'Missing core/lib'
            }

            # Save Windows Arduino paths into .env if empty/Linux default
            Set-EnvVarIfMissingOrLinuxDefault -EnvPath $envPath -Key 'ARDUINO_CLI_PATH' -Value $ArduinoCliPath
            Set-EnvVarIfMissingOrLinuxDefault -EnvPath $envPath -Key 'ARDUINO_WORK_DIR' -Value (Join-Path $AppDir '.data\arduino_builds')
        }
    }

    # -----------------------------------------------------------------------
    # STEP 6: Optional Python 3.12 + ModelAssistant (SSCMA) + Arm Ethos-U Vela
    # -----------------------------------------------------------------------
    if ($SkipML) {
        Write-Log -Level 'INFO' -Message 'Skipping Python/SSCMA/Vela ML toolchain (-SkipML specified).'
        Add-StepResult -Component 'Python ML (SSCMA + Vela)' -Status 'SKIPPED' -Details '-SkipML'
    } else {
        Write-Log -Level 'STEP' -Message '6. Checking Python (>= 3.10, 3.12 recommended), SSCMA & Ethos-U Vela'
        $pyInfo = Find-PythonBin
        if (-not $pyInfo) {
            if ($HasWinget -and (Confirm-Install `
                -ItemName 'Python 3.12 (Python.Python.3.12)' `
                -Reason 'Optional: required for local SSCMA model training, INT8 quantization, and Arm Ethos-U55 Vela compilation.' `
                -Method 'winget install --id Python.Python.3.12 -e --source winget')) {
                Invoke-LoggedCommand -FilePath 'winget' -Arguments @('install', '--id', 'Python.Python.3.12', '-e', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements') -Retries 2
                Refresh-SessionPath
                $pyInfo = Find-PythonBin
            }
        }

        if (-not $pyInfo) {
            Write-Log -Level 'INFO' -Message 'Python ML toolchain skipped (not installed). Web IDE, Node editor, Code view, and Arduino compilation still work normally.'
            Add-StepResult -Component 'Python ML (SSCMA + Vela)' -Status 'SKIPPED' -Details 'Python not installed'
        } else {
            Write-Log -Level 'OK' -Message "Python detected: $($pyInfo.Version) ($($pyInfo.Exe))"
            if ($pyInfo.Major -eq 3 -and $pyInfo.Minor -lt 12) {
                Write-Log -Level 'WARN' -Message "Python 3.12 is recommended for onnx2tf>=2.5.0; found $($pyInfo.Version)."
            }

            $sscmaDir = Join-Path $AppDir '.tools\ModelAssistant'
            $venvDir  = Join-Path $AppDir '.venv-sscma'
            $venvPy   = Join-Path $venvDir 'Scripts\python.exe'
            $venvVela = Join-Path $venvDir 'Scripts\vela.exe'

            $mlReady = (Test-Path (Join-Path $sscmaDir 'tools\train.py')) -and (Test-Path $venvPy) -and (Test-Path $venvVela)
            if ($mlReady) {
                Write-Log -Level 'OK' -Message "Existing SSCMA venv & Vela detected at: $venvDir"
            } elseif (Confirm-Install `
                -ItemName 'Local SSCMA + Arm Ethos-U Vela Environment (.venv-sscma)' `
                -Reason 'Optional heavy download (~2-4 GB): clones Seeed-Studio/ModelAssistant and installs PyTorch, onnx2tf, and ethos-u-vela inside an isolated venv.' `
                -Method "git clone ModelAssistant -> .tools\ModelAssistant + pip install inside .venv-sscma") {

                if (-not (Test-CommandAvailable 'git')) {
                    throw 'Git is required to clone Seeed-Studio/ModelAssistant. Re-run and allow Git installation.'
                }

                New-Item -ItemType Directory -Path (Join-Path $AppDir '.tools') -Force | Out-Null
                if ((Test-Path $sscmaDir) -and -not (Test-Path (Join-Path $sscmaDir 'tools\train.py'))) {
                    Write-Log -Level 'WARN' -Message "Existing $sscmaDir is incomplete; removing and re-cloning..."
                    Remove-Item -LiteralPath $sscmaDir -Recurse -Force
                }
                if (-not (Test-Path $sscmaDir)) {
                    Invoke-LoggedCommand -FilePath 'git' -Arguments @('clone', '--depth', '1', 'https://github.com/Seeed-Studio/ModelAssistant.git', $sscmaDir) -Retries 2
                }

                if (-not (Test-Path $venvPy)) {
                    Invoke-LoggedCommand -FilePath $pyInfo.Exe -Arguments @('-m', 'venv', $venvDir)
                }

                $env:PIP_DISABLE_PIP_VERSION_CHECK = '1'
                Invoke-LoggedCommand -FilePath $venvPy -Arguments @('-m', 'pip', 'install', '--upgrade', 'pip', 'setuptools', 'wheel', 'packaging', 'pyserial') -Retries 2
                Invoke-LoggedCommand -FilePath $venvPy -Arguments @('-m', 'pip', 'install', '--prefer-binary', '--upgrade-strategy', 'only-if-needed', '-r', (Join-Path $sscmaDir 'requirements.txt')) -Retries 2
                Invoke-LoggedCommand -FilePath $venvPy -Arguments @(
                    '-m', 'pip', 'install', '--prefer-binary', '--upgrade-strategy', 'only-if-needed',
                    'numpy>=1.23.0,<2.3.0', 'ethos-u-vela>=4.2.0,<=5.1.0',
                    'six', 'onnx2tf>=2.5.0,<=2.6.8', 'onnx-graphsurgeon', 'sng4onnx', 'sne4onnx', 'onnxoptimizer', 'ai-edge-litert', 'flatbuffers'
                ) -Retries 2
                Invoke-LoggedCommand -FilePath $venvPy -Arguments @('-m', 'pip', 'install', '-e', $sscmaDir, '--no-deps') -AllowFailure | Out-Null
                $mlReady = (Test-Path $venvPy) -and (Test-Path $venvVela)
            }

            if ($mlReady) {
                Invoke-LoggedCommand -FilePath $venvPy -Arguments @('-m', 'py_compile', (Join-Path $AppDir 'server\workers\train_sscma.py')) -QuietOutput
                $velaVer = (Invoke-LoggedCommand -FilePath $venvVela -Arguments @('--version') -AllowFailure -QuietOutput).Stdout.Trim()
                Write-Log -Level 'OK' -Message "Python worker & Vela verified: $velaVer"
                Set-EnvVarIfMissingOrLinuxDefault -EnvPath $envPath -Key 'SSCMA_DIR' -Value $sscmaDir
                Set-EnvVarIfMissingOrLinuxDefault -EnvPath $envPath -Key 'SSCMA_PYTHON' -Value $venvPy
                Add-StepResult -Component 'Python ML (SSCMA + Vela)' -Status 'OK' -Details "venv OK | vela=$velaVer"
            } else {
                Add-StepResult -Component 'Python ML (SSCMA + Vela)' -Status 'SKIPPED' -Details 'User declined (can use Colab T4)'
            }
        }
    }

    # -----------------------------------------------------------------------
    # STEP 7: Summary Table
    # -----------------------------------------------------------------------
    Write-Log -Level 'STEP' -Message '7. Verification Summary'
    foreach ($row in $script:StepResults) {
        $color = switch ($row.Status) {
            'OK'        { 'Green' }
            'INSTALLED' { 'Green' }
            'WARN'      { 'Yellow' }
            'FAILED'    { 'Red' }
            default     { 'DarkGray' }
        }
        Write-Host ("  [{0,-9}] {1,-26} {2}" -f $row.Status, $row.Component, $row.Details) -ForegroundColor $color
    }
    Write-Log -Level 'INFO' -Message "Detailed installation log saved to: $LogFile"

    # -----------------------------------------------------------------------
    # STEP 8: Optional Server Launch & /api/health Check
    # -----------------------------------------------------------------------
    if ($SetupOnly) {
        Write-Host ''
        Write-Host "Setup complete (-SetupOnly). Run the app anytime with:" -ForegroundColor Green
        Write-Host "  npm run dev" -ForegroundColor White
        Write-Host "  (or production: `$env:NODE_ENV='production'; npm start)" -ForegroundColor DarkGray
        exit 0
    }

    $shouldRun = $StartServer.IsPresent
    if (-not $shouldRun -and -not $Yes -and [Environment]::UserInteractive) {
        $ans = Read-Host "`nStart Grove Vision Studio on http://localhost:$Port now and verify /api/health? [Y/n]"
        $shouldRun = [string]::IsNullOrWhiteSpace($ans) -or $ans -match '^(y|yes)$'
    }

    if ($shouldRun) {
        Write-Log -Level 'STEP' -Message "8. Launching Grove Vision Studio on port $Port"
        $env:PORT = "$Port"
        $env:NODE_ENV = 'production'
        $serverLog = Join-Path $LogDir "server-startup-$Timestamp.log"
        $tsxCli = Join-Path $AppDir 'node_modules\tsx\dist\cli.mjs'
        if (Test-Path $tsxCli) {
            $proc = Start-Process -FilePath 'node' -ArgumentList @($tsxCli, 'server.ts') -WorkingDirectory $AppDir -NoNewWindow -PassThru -RedirectStandardOutput $serverLog -RedirectStandardError ($serverLog + '.err')
        } else {
            $proc = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/d', '/c', 'npx.cmd tsx server.ts') -WorkingDirectory $AppDir -NoNewWindow -PassThru -RedirectStandardOutput $serverLog -RedirectStandardError ($serverLog + '.err')
        }
        try {
            $healthy = $false
            for ($i = 0; $i -lt 30; $i++) {
                if ($proc.HasExited) {
                    Write-Log -Level 'ERROR' -Message "Server exited prematurely (code=$($proc.ExitCode)). Tail of logs:"
                    if (Test-Path ($serverLog + '.err')) { Get-Content ($serverLog + '.err') -Tail 30 | ForEach-Object { Write-Log -Level 'ERROR' -Message $_ } }
                    if (Test-Path $serverLog) { Get-Content $serverLog -Tail 20 | ForEach-Object { Write-Log -Level 'INFO' -Message $_ } }
                    throw "Server crashed during startup."
                }
                try {
                    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 -ErrorAction Stop
                    if ($resp -and $resp.PSObject.Properties['ok'] -and $resp.ok -eq $true) {
                        $healthy = $true
                        $capJson = if ($resp.PSObject.Properties['capabilities']) { $resp.capabilities | ConvertTo-Json -Compress } else { '{}' }
                        Write-Log -Level 'OK' -Message "Server healthy! Capabilities: $capJson"
                        break
                    }
                } catch { }
                Start-Sleep -Seconds 1
            }

            if (-not $healthy) {
                throw "Server did not respond on http://127.0.0.1:$Port/api/health within 30s. Check $serverLog"
            }

            Write-Host ''
            Write-Host "  Grove Vision Studio is running at: http://localhost:$Port" -ForegroundColor Green
            Write-Host "  Runtime logs are stored in: $LogDir" -ForegroundColor DarkGray
            Write-Host "  Press Ctrl+C to stop the server cleanly." -ForegroundColor DarkGray
            Write-Host ''
            Wait-Process -Id $proc.Id
        } finally {
            if ($proc -and -not $proc.HasExited) {
                Write-Log -Level 'INFO' -Message "Stopping server process tree (PID $($proc.Id))..."
                try {
                    & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null
                } catch {
                    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                }
            }
        }
    } else {
        Write-Host ''
        Write-Host "Setup complete. To launch anytime:" -ForegroundColor Green
        Write-Host "  npm run dev      # development mode" -ForegroundColor White
        Write-Host "  npm start        # production server (after npm run build)" -ForegroundColor White
    }
} catch {
    $script:FatalError = $_
    Write-Log -Level 'ERROR' -Message "SETUP FAILED: $($_.Exception.Message)"
    if ($_.ScriptStackTrace) {
        Write-Log -Level 'ERROR' -Message "StackTrace:`n$($_.ScriptStackTrace)"
    }
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Red
    Write-Host '  Installation encountered an error.' -ForegroundColor Red
    Write-Host "  Please share this log file for fast troubleshooting:" -ForegroundColor Yellow
    Write-Host "    $LogFile" -ForegroundColor White
    Write-Host "    $TranscriptFile" -ForegroundColor White
    Write-Host '================================================================' -ForegroundColor Red
    exit 1
} finally {
    if ($script:TranscriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}
