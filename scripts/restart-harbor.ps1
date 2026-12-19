# Restart Harbor on Windows: stop only the node processes that run server.mjs
# and listen on Harbor's port, then start Harbor again (LAN mode by default).
#
#   restart-lan.cmd                      double-click-friendly wrapper (LAN mode, port 5573)
#   .\scripts\restart-harbor.ps1         same, LAN mode (0.0.0.0)
#   .\scripts\restart-harbor.ps1 -Local  loopback only (127.0.0.1)
#   .\scripts\restart-harbor.ps1 -Port 5580
#   .\scripts\restart-harbor.ps1 -WhatIf list what would be stopped, change nothing
#
# Safety rules: only processes whose executable is node.exe and whose command
# line runs this project's server.mjs (full path, or a relative server.mjs
# from the project folder) are stopped, and only when they own a listening
# socket on the chosen port. Names such as unrelated-server.mjs never match.
# Nothing else is touched. If anything listening on the port is not a Harbor
# node server.mjs process, nothing is stopped at all.
# The script is ASCII only so Windows PowerShell 5.1 reads it correctly.

[CmdletBinding()]
param(
  [int]$Port = 0,
  [switch]$Local,
  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$serverPath = Join-Path $root 'server.mjs'
$dryRun = [bool]$WhatIf

if (-not (Test-Path -LiteralPath $serverPath)) {
  Write-Host "restart-harbor: server.mjs not found next to scripts\ ($root)." -ForegroundColor Red
  exit 1
}

if ($Port -le 0) {
  $envPort = $env:HARBOR_PORT
  if (-not $envPort) { $envPort = $env:AGENT_DECK_PORT }
  if ($envPort -and $envPort -match '^\d+$') { $Port = [int]$envPort } else { $Port = 5573 }
}
if ($Port -lt 1 -or $Port -gt 65535) {
  Write-Host "restart-harbor: invalid port '$Port'." -ForegroundColor Red
  exit 1
}

function Get-Listeners([int]$p) {
  if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    try {
      $rows = @(Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue)
      if ($rows.Count -gt 0) {
        return @($rows | ForEach-Object { [pscustomobject]@{ Pid = [int]$_.OwningProcess; Address = [string]$_.LocalAddress } })
      }
      return @()
    } catch {
      # Older systems without the cmdlet fall through to netstat.
    }
  }
  $found = @()
  $netstat = & netstat -ano -p TCP 2>$null
  foreach ($line in $netstat) {
    $match = [regex]::Match($line, '^\s*TCP\s+(\S+):' + $p + '\s+\S+\s+LISTENING\s+(\d+)\s*$')
    if ($match.Success) {
      $found += [pscustomobject]@{ Address = $match.Groups[1].Value; Pid = [int]$match.Groups[2].Value }
    }
  }
  return @($found)
}

function Split-CommandLine([string]$line) {
  $tokens = @()
  $current = ''
  $inQuotes = $false
  for ($i = 0; $i -lt $line.Length; $i++) {
    $ch = $line[$i]
    if ($ch -eq '"') { $inQuotes = -not $inQuotes; continue }
    if (-not $inQuotes -and [char]::IsWhiteSpace($ch)) {
      if ($current.Length -gt 0) { $tokens += $current; $current = '' }
      continue
    }
    $current += $ch
  }
  if ($current.Length -gt 0) { $tokens += $current }
  return @($tokens)
}

function Get-HarborPid([int]$p) {
  # Returns the node.exe pid running this project's server.mjs for this
  # listener, 'other' when the listener is some other program, or $null when
  # the process is gone. The script argument must be server.mjs itself: an
  # absolute path equal to $serverPath, or a relative server.mjs (old and
  # double-clicked windows start it as "node server.mjs" from this folder).
  $proc = Get-Process -Id $p -ErrorAction SilentlyContinue
  if (-not $proc) { return $null }
  $name = ([string]$proc.ProcessName).ToLowerInvariant()
  if ($name -ne 'node') { return 'other' }
  try {
    $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId = $p").CommandLine
  } catch {
    return 'other'
  }
  if (-not $cmd) { return 'other' }
  $tokens = @(Split-CommandLine ([string]$cmd))
  if ($tokens.Count -lt 2) { return 'other' }
  $scriptArg = $null
  for ($i = 1; $i -lt $tokens.Count; $i++) {
    if ($tokens[$i].StartsWith('-')) { continue }
    $scriptArg = $tokens[$i]
    break
  }
  if (-not $scriptArg) { return 'other' }
  try {
    $normalized = $scriptArg.Replace('/', '\')
    if ([System.IO.Path]::IsPathRooted($normalized)) {
      $resolved = [System.IO.Path]::GetFullPath($normalized)
      $expected = [System.IO.Path]::GetFullPath($serverPath)
      if ($resolved -ieq $expected) { return $p }
      return 'other'
    }
    $dir = [System.IO.Path]::GetDirectoryName($normalized)
    $base = [System.IO.Path]::GetFileName($normalized)
    if ($base -ieq 'server.mjs' -and ($dir -eq '' -or $dir -eq '.' -or $dir -eq '.\')) {
      return $p
    }
  } catch {
    return 'other'
  }
  return 'other'
}

Write-Host "Harbor restart on port $Port. Only node server.mjs listeners on this port are stopped."
$listeners = Get-Listeners $Port
$pids = @($listeners | ForEach-Object { $_.Pid } | Sort-Object -Unique)
$stale = @()
$foreign = @()
foreach ($pidValue in $pids) {
  $kind = Get-HarborPid $pidValue
  if ($kind -eq 'other') {
    $foreign += $pidValue
  } elseif ($kind -ne $null) {
    $stale += [int]$kind
  }
}

if ($foreign.Count -gt 0) {
  Write-Host "restart-harbor: pid(s) $($foreign -join ', ') listen on port $Port but are not node server.mjs. Nothing was stopped." -ForegroundColor Red
  Write-Host "Close that program yourself, or run with -Port <other port>." -ForegroundColor Red
  exit 1
}

foreach ($pidValue in $stale) {
  $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
  if (-not $proc) { continue }
  $started = try { $proc.StartTime.ToString('yyyy-MM-dd HH:mm:ss') } catch { 'unknown' }
  if ($dryRun) {
    Write-Host "What if: would stop Harbor pid $pidValue (started $started)."
    continue
  }
  try {
    # Force is used from the first attempt: a console node process has no window
    # for CloseMainWindow, so this is the same stop, just unconditional.
    Stop-Process -Id $pidValue -Force -ErrorAction Stop
    Write-Host "Stopped Harbor pid $pidValue (started $started)."
  } catch {
    Write-Host "restart-harbor: could not stop pid $pidValue`: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
  }
}
if ($stale.Count -eq 0) {
  Write-Host "No running Harbor found on port $Port."
}

# Wait for the port to be released so the new server does not trip its own
# preflight check against the instance that is still shutting down.
if ($dryRun) {
  Write-Host "What if: would now start $serverPath with HARBOR_PORT=$Port."
  exit 0
}
$deadline = (Get-Date).AddSeconds(10)
do {
  Start-Sleep -Milliseconds 250
  $left = @(Get-Listeners $Port)
} while ($left.Count -gt 0 -and (Get-Date) -lt $deadline)
if ($left.Count -gt 0) {
  $ownerPids = @($left | ForEach-Object { $_.Pid } | Sort-Object -Unique)
  Write-Host "restart-harbor: port $Port is still in use by pid(s) $($ownerPids -join ', ')." -ForegroundColor Red
  Write-Host "Wait a moment and run restart-lan.cmd again, or stop that process yourself." -ForegroundColor Red
  exit 1
}

Write-Host 'Starting Harbor...'
$env:HARBOR_PORT = [string]$Port
if ($Local) {
  $env:HARBOR_HOST = '127.0.0.1'
  $mode = 'loopback only'
} else {
  $env:HARBOR_HOST = '0.0.0.0'
  $mode = 'LAN'
}
Write-Host "Harbor mode: $mode, port $Port. Press Ctrl+C to stop."
Push-Location $root
try {
  & node $serverPath
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
