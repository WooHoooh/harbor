# windows-startup.ps1 - add or remove Harbor from Windows sign-in startup.
#
#   -Status              read the current setting (no administrator rights needed)
#   -Enable [-Elevate]   add HKLM Run entry "Harbor" (launches scripts\start-hidden.vbs)
#   -Disable [-Elevate]  remove the HKLM Run entry "Harbor"
#
# With -Elevate and without administrator rights, the script starts itself
# again through Start-Process -Verb RunAs (one UAC prompt). The elevated copy
# writes its JSON answer to a temporary result file and the first copy prints
# it to stdout. Every answer is one compact JSON line:
#   {"ok":true,"enabled":true,"message":"...","error":""}
#
# This script is ASCII only so Windows PowerShell 5.1 reads it correctly.

param(
  [switch]$Status,
  [switch]$Enable,
  [switch]$Disable,
  [switch]$Elevate,
  [string]$ResultFile = ''
)

$ErrorActionPreference = 'Stop'
$RunKey = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'
$EntryName = 'Harbor'
$Launcher = Join-Path $PSScriptRoot 'start-hidden.vbs'

function Write-Result {
  param(
    [bool]$Ok,
    [bool]$Enabled,
    [string]$Message = '',
    [string]$ErrorText = ''
  )
  $payload = [ordered]@{ ok = $Ok; enabled = $Enabled; message = $Message; error = $ErrorText }
  $json = $payload | ConvertTo-Json -Compress
  Write-Output $json
  if ($ResultFile) {
    try { Set-Content -LiteralPath $ResultFile -Value $json -Encoding UTF8 } catch { }
  }
}

function Test-IsAdmin {
  try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch {
    return $false
  }
}

function Get-StartupValue {
  try {
    $item = Get-ItemProperty -Path $RunKey -Name $EntryName -ErrorAction Stop
    return [string]$item.$EntryName
  } catch {
    return ''
  }
}

if ($Status) {
  if (-not (Test-Path -LiteralPath $Launcher)) {
    Write-Result $false $false '' 'The Harbor startup launcher is missing.'
    exit 0
  }
  $current = Get-StartupValue
  if ($current) {
    Write-Result $true $true 'Harbor starts with Windows.' ''
  } else {
    Write-Result $true $false 'Harbor does not start with Windows.' ''
  }
  exit 0
}

if (-not $Enable -and -not $Disable) {
  Write-Result $false $false '' 'Choose -Status, -Enable, or -Disable.'
  exit 2
}

if (-not (Test-IsAdmin)) {
  if (-not $Elevate) {
    Write-Result $false $false '' 'Administrator permission is required to change Windows startup.'
    exit 1
  }
  $tempResult = [System.IO.Path]::GetTempFileName()
  $action = '-Disable'
  if ($Enable) { $action = '-Enable' }
  $quotedScript = '"' + $PSCommandPath + '"'
  $quotedResult = '"' + $tempResult + '"'
  $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $quotedScript, $action, '-ResultFile', $quotedResult)
  $proc = $null
  try {
    $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList -Wait -PassThru -WindowStyle Hidden
  } catch {
    Remove-Item -LiteralPath $tempResult -Force -ErrorAction SilentlyContinue
    Write-Result $false $false '' 'Administrator permission was not granted.'
    exit 1
  }
  $content = ''
  try {
    if (Test-Path -LiteralPath $tempResult) {
      $content = (Get-Content -LiteralPath $tempResult -Raw -ErrorAction Stop).Trim()
    }
  } catch {
    $content = ''
  }
  Remove-Item -LiteralPath $tempResult -Force -ErrorAction SilentlyContinue
  if ($content) {
    Write-Output $content
    if ($content -match '"ok"\s*:\s*false') { exit 1 }
    exit 0
  }
  $code = 1
  if ($proc) { $code = $proc.ExitCode }
  Write-Result $false $false '' ('Administrator setup did not finish (exit code ' + $code + ').')
  exit 1
}

try {
  if ($Enable) {
    if (-not (Test-Path -LiteralPath $Launcher)) {
      throw ('Startup launcher not found: ' + $Launcher)
    }
    $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $command = '"' + $wscript + '" "' + $Launcher + '"'
    if (-not (Test-Path -Path $RunKey)) {
      New-Item -Path $RunKey -Force | Out-Null
    }
    New-ItemProperty -Path $RunKey -Name $EntryName -Value $command -PropertyType String -Force | Out-Null
    Write-Result $true $true 'Harbor will start when you sign in to Windows.' ''
  } else {
    try { Remove-ItemProperty -Path $RunKey -Name $EntryName -ErrorAction Stop } catch { }
    Write-Result $true $false 'Harbor will no longer start with Windows.' ''
  }
  exit 0
} catch {
  Write-Result $false $false '' ([string]$_.Exception.Message)
  exit 1
}
