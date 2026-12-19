# Query and control the Windows system media session (SMTC).
# Browser tabs (YouTube Music in Helium/Chrome/Edge) and desktop players
# publish their now-playing data and transport controls here.
# ASCII only so Windows PowerShell 5.1 reads it correctly.
#
# One-shot:
#   powershell -File scripts/media-session.ps1 -Action status
# Persistent bridge (Node sends one command per line, reads one JSON line):
#   powershell -File scripts/media-session.ps1 -Serve -ParentPid <pid>

param(
  [ValidateSet('status', 'playpause', 'play', 'pause', 'next', 'previous', 'stop', 'art')]
  [string]$Action = 'status',
  [switch]$Serve,
  [int]$ParentPid = 0
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch { /* keep the console defaults if the streams cannot be changed */ }

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null

$script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.IsGenericMethod -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRtOperation($operation, [Type]$resultType) {
  if ($null -eq $operation) { return $null }
  $task = $script:asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

function Get-StatusName($value) {
  if ($null -eq $value) { return 'Unknown' }
  $name = [string]$value
  if ($name -match '^\d+$') {
    switch ([int]$name) {
      0 { return 'Closed' }
      1 { return 'Opened' }
      2 { return 'Changing' }
      3 { return 'Stopped' }
      4 { return 'Playing' }
      5 { return 'Paused' }
    }
  }
  return $name
}

function Get-AppLabel([string]$appId) {
  if (-not $appId) { return 'Media' }
  $id = $appId.ToLowerInvariant()
  if ($id -match 'helium') { return 'Helium' }
  if ($id -match 'chrome') { return 'Chrome' }
  if ($id -match 'msedge|edge') { return 'Edge' }
  if ($id -match 'firefox') { return 'Firefox' }
  if ($id -match 'spotify') { return 'Spotify' }
  if ($id -match 'musicbee') { return 'MusicBee' }
  if ($id -match 'foobar') { return 'foobar2000' }
  if ($id -match 'vlc') { return 'VLC' }
  if ($id -match 'mediaplayer') { return 'Media Player' }
  $tail = $appId -replace '.*[\\/]', ''
  $tail = $tail -replace '\.exe$', ''
  if ($tail) { return $tail }
  return 'Media'
}

function Convert-TimeSpanToSeconds($span) {
  if ($null -eq $span) { return 0 }
  try { return [math]::Round($span.TotalSeconds, 2) } catch { return 0 }
}

function Get-TargetSession($manager) {
  $entries = @()
  foreach ($item in @($manager.GetSessions())) {
    try {
      $props = Await-WinRtOperation ($item.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $info = $item.GetPlaybackInfo()
      $entries += [pscustomobject]@{
        Session = $item
        Props = $props
        AppId = [string]$item.SourceAppUserModelId
        Title = [string]$props.Title
        Artist = [string]$props.Artist
        Album = [string]$props.AlbumTitle
        Status = Get-StatusName $info.PlaybackStatus
        HasTitle = -not [string]::IsNullOrWhiteSpace([string]$props.Title)
        Controls = $info.Controls
      }
    } catch { /* skip sessions that close while reading */ }
  }
  $target = $entries | Where-Object { $_.HasTitle -and $_.Status -eq 'Playing' } | Select-Object -First 1
  if ($null -eq $target) {
    $target = $entries | Where-Object { $_.HasTitle -and $_.Status -eq 'Paused' } | Select-Object -First 1
  }
  if ($null -eq $target) {
    $target = $entries | Where-Object { $_.HasTitle } | Select-Object -First 1
  }
  return [pscustomobject]@{ Target = $target; Count = @($entries | Where-Object { $_.HasTitle }).Count }
}

function Get-MediumJson($value) {
  return ($value | ConvertTo-Json -Depth 6 -Compress)
}

function Get-StatusPayload($manager) {
  if ($null -eq $manager) {
    return @{ ok = $true; available = $false; session = $null; sessions = 0; platform = 'win32' }
  }
  $found = Get-TargetSession $manager
  $target = $found.Target
  if ($null -eq $target) {
    return @{ ok = $true; available = $false; session = $null; sessions = $found.Count; platform = 'win32' }
  }
  $timeline = $null
  try { $timeline = $target.Session.GetTimelineProperties() } catch { $timeline = $null }
  $controls = $target.Controls
  return @{
    ok = $true
    available = $true
    platform = 'win32'
    sessions = $found.Count
    session = @{
      appId = $target.AppId
      app = Get-AppLabel $target.AppId
      title = $target.Title
      artist = $target.Artist
      album = $target.Album
      status = $target.Status
      playing = ($target.Status -eq 'Playing')
      position = if ($timeline) { Convert-TimeSpanToSeconds $timeline.Position } else { 0 }
      duration = if ($timeline) { Convert-TimeSpanToSeconds ($timeline.EndTime - $timeline.StartTime) } else { 0 }
      canPlay = [bool]$controls.IsPlayEnabled
      canPause = [bool]$controls.IsPauseEnabled
      canNext = [bool]$controls.IsNextEnabled
      canPrevious = [bool]$controls.IsPreviousEnabled
      hasArtwork = ($null -ne $target.Props.Thumbnail)
    }
  }
}

function Get-ArtDataUrl($manager) {
  if ($null -eq $manager) { return @{ ok = $false; error = 'Media session unavailable.' } }
  $found = Get-TargetSession $manager
  $target = $found.Target
  if ($null -eq $target) { return @{ ok = $false; error = 'No media session found.' } }
  $thumb = $target.Props.Thumbnail
  if ($null -eq $thumb) { return @{ ok = $true; art = '' } }
  $stream = Await-WinRtOperation ($thumb.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  if ($null -eq $stream -or $stream.Size -le 0) { return @{ ok = $true; art = '' } }
  $size = [int]$stream.Size
  if ($size -gt 1800000) { $size = 1800000 }
  $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
  try {
    $loaded = Await-WinRtOperation ($reader.LoadAsync([uint32]$size)) ([uint32])
    $bytes = New-Object byte[] ([int]$loaded)
    $reader.ReadBytes($bytes)
  } finally {
    try { $reader.Dispose() } catch { }
  }
  $mime = [string]$stream.ContentType
  if (-not $mime -or $mime -notmatch '^image/') { $mime = 'image/jpeg' }
  try { $stream.Dispose() } catch { }
  return @{ ok = $true; art = ('data:' + $mime + ';base64,' + [Convert]::ToBase64String($bytes)); mime = $mime }
}

function Invoke-MediaAction($manager, [string]$name) {
  if ($null -eq $manager) { return @{ ok = $false; error = 'Media session unavailable.' } }
  $found = Get-TargetSession $manager
  $target = $found.Target
  if ($null -eq $target) { return @{ ok = $false; error = 'No media session found.' } }
  $session = $target.Session
  $result = $false
  if ($name -eq 'playpause') {
    if ($target.Status -eq 'Playing') { $result = Await-WinRtOperation ($session.TryPauseAsync()) ([bool]) }
    else { $result = Await-WinRtOperation ($session.TryPlayAsync()) ([bool]) }
  } elseif ($name -eq 'play') {
    $result = Await-WinRtOperation ($session.TryPlayAsync()) ([bool])
  } elseif ($name -eq 'pause') {
    $result = Await-WinRtOperation ($session.TryPauseAsync()) ([bool])
  } elseif ($name -eq 'next') {
    $result = Await-WinRtOperation ($session.TrySkipNextAsync()) ([bool])
  } elseif ($name -eq 'previous') {
    $result = Await-WinRtOperation ($session.TrySkipPreviousAsync()) ([bool])
  } elseif ($name -eq 'stop') {
    $result = Await-WinRtOperation ($session.TryStopAsync()) ([bool])
  }
  return @{ ok = [bool]$result; action = $name }
}

function Invoke-Command($command) {
  $name = ([string]$command).Trim().ToLowerInvariant()
  if (-not $name) { $name = 'status' }
  try {
    $manager = Await-WinRtOperation ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    if ($name -eq 'status') { return (Get-StatusPayload $manager) }
    if ($name -eq 'art') { return (Get-ArtDataUrl $manager) }
    if (@('playpause', 'play', 'pause', 'next', 'previous', 'stop') -contains $name) {
      return (Invoke-MediaAction $manager $name)
    }
    return @{ ok = $false; error = ('Unknown media command: ' + $name) }
  } catch {
    return @{ ok = $false; available = $false; error = $_.Exception.Message; platform = 'win32' }
  }
}

if ($Serve) {
  if ($ParentPid -gt 0) {
    try {
      Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Threading;
public static class HarborMediaParentWatch {
  public static void Start(int pid) {
    var thread = new Thread(() => {
      while (true) {
        try {
          var proc = Process.GetProcessById(pid);
          if (proc.HasExited) break;
        } catch {
          break;
        }
        Thread.Sleep(1000);
      }
      Environment.Exit(0);
    });
    thread.IsBackground = true;
    thread.Start();
  }
}
'@
      [HarborMediaParentWatch]::Start($ParentPid)
    } catch { /* parent watch is best effort */ }
  }
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $command = $line.Trim()
    if ($command -eq 'exit' -or $command -eq 'quit') { break }
    $payload = Invoke-Command $command
    [Console]::Out.WriteLine((Get-MediumJson $payload))
    [Console]::Out.Flush()
  }
  exit 0
}

$payload = Invoke-Command $Action
[Console]::Out.WriteLine((Get-MediumJson $payload))
if ($payload.ContainsKey('ok') -and -not $payload.ok -and ($payload.ContainsKey('error'))) {
  if ($Action -ne 'status' -and $Action -ne 'art') { exit 1 }
}
exit 0
