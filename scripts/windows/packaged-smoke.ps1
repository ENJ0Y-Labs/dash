param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$UpgradeInstallerPath
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class DashWindowNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter,
    int X, int Y, int cx, int cy, uint flags);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
"@

$testRoot = Join-Path $env:RUNNER_TEMP "dash-packaged-smoke"
$appDataRoot = Join-Path $testRoot "AppData"
$localAppDataRoot = Join-Path $testRoot "LocalAppData"
$userDataPath = Join-Path $appDataRoot "dash-desktop-pet"
$installPath = Join-Path $localAppDataRoot "Programs\Dash"
$appExe = Join-Path $installPath "Dash.exe"
$script:cdpId = 0
$script:socket = $null
$script:appProcess = $null
$runnerAppData = $env:APPDATA
$runnerLocalAppData = $env:LOCALAPPDATA

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "PACKAGED SMOKE FAILED: $Message" }
  Write-Host "PASS $Message"
}

function Install-Dash([string]$Path, [string]$ExpectedVersion) {
  $installer = [System.IO.Path]::GetFullPath($Path)
  Assert-True (Test-Path -LiteralPath $installer -PathType Leaf) "Installer exists: $installer"
  $install = Start-Process -FilePath $installer -ArgumentList "/S" -Wait -PassThru
  Assert-True ($install.ExitCode -eq 0) "NSIS installer completed with exit code $($install.ExitCode)"

  # NSIS resolves Windows known folders independently of process environment
  # overrides on some runner images. Check both the isolated and real per-user
  # LocalAppData roots, then use the uninstall registry as a final locator.
  $programRoots = @(
    (Join-Path $localAppDataRoot "Programs"),
    (Join-Path $runnerLocalAppData "Programs")
  ) | Select-Object -Unique
  $installedExe = $null
  foreach ($root in $programRoots) {
    $candidate = Join-Path $root "Dash\Dash.exe"
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      $installedExe = Get-Item -LiteralPath $candidate
      break
    }
  }

  if (-not $installedExe) {
    $uninstallRoot = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
    $entry = Get-ChildItem -LiteralPath $uninstallRoot -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -eq "Dash" -and $_.InstallLocation } |
      Select-Object -First 1
    if ($entry) {
      $candidate = Join-Path $entry.InstallLocation "Dash.exe"
      if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        $installedExe = Get-Item -LiteralPath $candidate
      }
    }
  }

  if (-not $installedExe) {
    throw "NSIS reported success but Dash.exe was not found in either per-user Programs directory or the uninstall registry."
  }
  $script:appExe = $installedExe.FullName
  $script:installPath = Split-Path -Parent $script:appExe
  Assert-True (Test-Path -LiteralPath $script:appExe -PathType Leaf) "Per-user Dash.exe located at $script:appExe"
  $versionInfo = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($script:appExe)
  Assert-True ($versionInfo.ProductName -eq "Dash") "Installed executable has the Dash product name"
  Assert-True ($versionInfo.ProductVersion.StartsWith($ExpectedVersion)) "Installed executable reports version $ExpectedVersion"
}

function Invoke-Cdp([string]$Method, [hashtable]$Params) {
  $script:cdpId++
  $payload = @{ id = $script:cdpId; method = $Method; params = $Params } | ConvertTo-Json -Depth 20 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
  $segment = [ArraySegment[byte]]::new($bytes)
  $script:socket.SendAsync($segment, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()

  while ($true) {
    $memory = [System.IO.MemoryStream]::new()
    do {
      $buffer = [byte[]]::new(65536)
      $receiveSegment = [ArraySegment[byte]]::new($buffer)
      $received = $script:socket.ReceiveAsync($receiveSegment, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
      if ($received.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
        throw "DevTools websocket closed while waiting for $Method."
      }
      $memory.Write($buffer, 0, $received.Count)
    } while (-not $received.EndOfMessage)
    $message = [System.Text.Encoding]::UTF8.GetString($memory.ToArray())
    $memory.Dispose()
    $response = $message | ConvertFrom-Json
    if ($response.id -eq $script:cdpId) {
      if ($response.error) { throw "CDP $Method failed: $($response.error.message)" }
      return $response
    }
  }
}

function Invoke-Renderer([string]$Expression) {
  $response = Invoke-Cdp "Runtime.evaluate" @{
    expression = $Expression
    returnByValue = $true
    awaitPromise = $true
    userGesture = $true
  }
  if ($response.result.exceptionDetails) {
    throw "Renderer evaluation failed: $($response.result.exceptionDetails.text)"
  }
  return $response.result.result.value
}

function Start-PackagedDash {
  # Use an ephemeral loopback port without overriding userData. This exercises
  # the real packaged app identity path while keeping DevTools local to CI.
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $port = $listener.LocalEndpoint.Port
  $listener.Stop()
  $script:debugPort = $port

  $script:appProcess = Start-Process -FilePath $appExe -ArgumentList @("--remote-debugging-port=$port") -PassThru
  $deadline = (Get-Date).AddSeconds(45)
  $target = $null
  while ((Get-Date) -lt $deadline -and -not $target) {
    if ($script:appProcess.HasExited) {
      throw "Dash exited before opening its local debugging endpoint (exit $($script:appProcess.ExitCode))."
    }
    try {
      $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 2
      $target = $targets | Where-Object { $_.type -eq "page" -and $_.url -like "app://dash/*" } | Select-Object -First 1
    } catch { Start-Sleep -Milliseconds 250 }
  }
  Assert-True ([bool]$target) "Packaged renderer loaded the app://dash origin"
  $script:socket = [System.Net.WebSockets.ClientWebSocket]::new()
  $script:socket.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
  [void](Invoke-Cdp "Runtime.enable" @{})
  [void](Invoke-Cdp "Page.enable" @{})
  $ready = $false
  $readyDeadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $readyDeadline -and -not $ready) {
    try {
      $ready = Invoke-Renderer 'document.readyState === "complete" && typeof window.dash === "object" && (()=>{const i=document.querySelector(".pet-image");return !!i&&i.complete&&i.naturalWidth>0})()'
    } catch { }
    if (-not $ready) { Start-Sleep -Milliseconds 200 }
  }
  Assert-True ($ready -eq $true) "Packaged renderer, preload bridge and character image are ready"
}

function Get-DashWindowHandle {
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $process = Get-Process -Id $script:appProcess.Id -ErrorAction SilentlyContinue
    if ($process -and $process.MainWindowHandle -ne 0) {
      return [IntPtr]$process.MainWindowHandle
    }
    Start-Sleep -Milliseconds 200
  }
  throw "Could not obtain the installed Dash native window handle."
}

function Get-DashWindowRect {
  $handle = Get-DashWindowHandle
  $rect = [DashWindowNative+RECT]::new()
  $ok = [DashWindowNative]::GetWindowRect($handle, [ref]$rect)
  if (-not $ok) { throw "GetWindowRect failed with Win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())." }
  return $rect
}

function Stop-PackagedDash {
  $hasControlChannel = $script:socket -and $script:socket.State -eq [System.Net.WebSockets.WebSocketState]::Open
  if ($hasControlChannel) {
    try { [void](Invoke-Renderer "window.dash.exitApp(); true") } catch { }
  }

  if ($script:appProcess -and -not $script:appProcess.HasExited) {
    if ($hasControlChannel) {
      if (-not $script:appProcess.WaitForExit(15000)) {
        Stop-Process -Id $script:appProcess.Id -Force -ErrorAction SilentlyContinue
        throw "Dash did not shut down cleanly within 15 seconds."
      }
    }
    else {
      [void]$script:appProcess.CloseMainWindow()
      if (-not $script:appProcess.WaitForExit(5000)) {
        Stop-Process -Id $script:appProcess.Id -Force -ErrorAction SilentlyContinue
      }
    }
  }

  Assert-True ($script:appProcess -and $script:appProcess.HasExited) "Packaged application process exited cleanly"
  if ($script:socket) { $script:socket.Dispose() }
  $script:socket = $null
  $script:appProcess = $null
}

function Assert-RestoredState([string]$Stage) {
  Start-PackagedDash
  $renderer = Invoke-Renderer 'JSON.stringify({title:document.title,imageLoaded:(()=>{const i=document.querySelector(".pet-image");return !!i&&i.complete&&i.naturalWidth>0})(),bridge:typeof window.dash,bridgeFrozen:Object.isFrozen(window.dash),bridgeKeys:Object.keys(window.dash).length,nodeAccess:[typeof require,typeof process,typeof module],csp:document.querySelector("meta[http-equiv=\"Content-Security-Policy\"]")?.content||""})' | ConvertFrom-Json
  Assert-True ($renderer.title -eq "Dash") "$Stage document title"
  Assert-True ($renderer.imageLoaded -eq $true) "$Stage character image loaded from ASAR"
  Assert-True ($renderer.bridge -eq "object" -and $renderer.bridgeFrozen -eq $true -and $renderer.bridgeKeys -eq 14) "$Stage scoped preload bridge is frozen and unchanged"
  Assert-True (($renderer.nodeAccess -join ",") -eq "undefined,undefined,undefined") "$Stage renderer has no Node.js globals"
  Assert-True ($renderer.csp -like "*default-src 'none'*" -and $renderer.csp -like "*script-src 'self'*") "$Stage restrictive CSP remains active"

  $asset = Invoke-Renderer 'JSON.stringify({src:document.querySelector(".pet-image").currentSrc,loaded:document.querySelector(".pet-image").complete,naturalWidth:document.querySelector(".pet-image").naturalWidth})' | ConvertFrom-Json
  Write-Host "Character asset URL after ${Stage}: $($asset.src)"
  Assert-True ($asset.src -like "app://dash/*" -and $asset.loaded -and $asset.naturalWidth -gt 0) "$Stage custom protocol serves the packaged character asset"

  $snapshot = Invoke-Renderer '(async()=>JSON.stringify(await window.dash.loadPersonalityState()))()' | ConvertFrom-Json
  Assert-True ($snapshot.writable -eq $true) "$Stage persistence store remains writable"
  Assert-True (
    [Math]::Abs($snapshot.state.energy - 63.25) -lt 0.001 -and
    [Math]::Abs($snapshot.state.hunger - 12.5) -lt 0.001 -and
    [Math]::Abs($snapshot.state.happiness - 91.75) -lt 0.001
  ) "$Stage fresh process restored Energy, Hunger and Happiness"

  $bounds = Get-DashWindowRect
  Assert-True ($bounds.Left -eq 140 -and $bounds.Top -eq 160) "$Stage fresh process restored the manually selected window position"
  Stop-PackagedDash
}

try {
  New-Item -ItemType Directory -Force -Path $testRoot, $appDataRoot, $localAppDataRoot | Out-Null
  $env:APPDATA = $appDataRoot
  $env:LOCALAPPDATA = $localAppDataRoot

  Install-Dash $InstallerPath "0.1.0"
  $startMenuRoots = @(
    (Join-Path $appDataRoot "Microsoft\Windows\Start Menu\Programs"),
    (Join-Path $runnerAppData "Microsoft\Windows\Start Menu\Programs")
  )
  $startMenuShortcut = $null
  foreach ($root in $startMenuRoots) {
    $startMenuShortcut = Get-ChildItem -Path $root -Filter "Dash.lnk" -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($startMenuShortcut) { break }
  }
  $desktopShortcut = Join-Path $env:USERPROFILE "Desktop\Dash.lnk"
  Assert-True ([bool]$startMenuShortcut) "Start Menu shortcut was created"
  Assert-True (Test-Path -LiteralPath $desktopShortcut) "Desktop shortcut was created"

  Start-PackagedDash

  $initial = Invoke-Renderer 'JSON.stringify({title:document.title,imageLoaded:(()=>{const i=document.querySelector(".pet-image");return !!i&&i.complete&&i.naturalWidth>0})(),bridge:typeof window.dash,bridgeFrozen:Object.isFrozen(window.dash),bridgeKeys:Object.keys(window.dash).length,nodeAccess:[typeof require,typeof process,typeof module],csp:document.querySelector("meta[http-equiv=\"Content-Security-Policy\"]")?.content||""})' | ConvertFrom-Json
  Assert-True ($initial.title -eq "Dash" -and $initial.imageLoaded) "Installed packaged renderer and character artwork loaded"
  Assert-True ($initial.bridge -eq "object" -and $initial.bridgeFrozen -and $initial.bridgeKeys -eq 14) "Installed preload bridge is intact"
  Assert-True (($initial.nodeAccess -join ",") -eq "undefined,undefined,undefined") "Installed renderer cannot access Node.js globals"
  Assert-True ($initial.csp -like "*default-src 'none'*") "Installed renderer CSP remains restrictive"

  $asset = Invoke-Renderer 'JSON.stringify({src:document.querySelector(".pet-image").currentSrc,loaded:document.querySelector(".pet-image").complete,naturalWidth:document.querySelector(".pet-image").naturalWidth})' | ConvertFrom-Json
  Write-Host "Installed character asset URL: $($asset.src)"
  Assert-True ($asset.src -like "app://dash/*" -and $asset.loaded -and $asset.naturalWidth -gt 0) "Installed app:// protocol serves the character asset from the ASAR"

  $save = Invoke-Renderer '(async()=>JSON.stringify(await window.dash.savePersonalityState({energy:63.25,hunger:12.5,happiness:91.75})))()' | ConvertFrom-Json
  Assert-True ($save.status -eq "saved") "Installed app saved a controlled personality snapshot"

  $windowHandle = Get-DashWindowHandle
  $positioned = [DashWindowNative]::SetWindowPos($windowHandle, [IntPtr]::Zero, 140, 160, 240, 260, 0x0014)
  Assert-True ($positioned -eq $true) "Native Windows API moved the packaged Dash window to the test position"
  [void](Invoke-Renderer "window.dash.endWindowDrag(); true")
  Start-Sleep -Milliseconds 700

  $stateFile = Join-Path $userDataPath "personality-state.json"
  Assert-True (Test-Path -LiteralPath $stateFile) "Phase 5 JSON state exists in the legacy userData directory"
  $saved = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
  Assert-True (
    [Math]::Abs($saved.state.energy - 63.25) -lt 0.001 -and
    [Math]::Abs($saved.state.hunger - 12.5) -lt 0.001 -and
    [Math]::Abs($saved.state.happiness - 91.75) -lt 0.001
  ) "Phase 5 JSON persisted exact personality values"
  Assert-True ($saved.windowPosition.x -eq 140 -and $saved.windowPosition.y -eq 160) "Phase 5 JSON persisted manual window position"
  Stop-PackagedDash

  Assert-RestoredState "Restart"
  Write-Host "Installing test-only 0.1.1 over the installed 0.1.0 build."
  Install-Dash $UpgradeInstallerPath "0.1.1"
  Assert-RestoredState "Upgrade"
  Write-Host "PASS 0.1.0-to-0.1.1 upgrade retained all saved user data"

  $uninstaller = Get-ChildItem -LiteralPath $installPath -Filter "Uninstall*.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  Assert-True ([bool]$uninstaller) "Per-user uninstaller exists"
  $uninstallProcess = Start-Process -FilePath $uninstaller.FullName -ArgumentList "/S" -Wait -PassThru
  Assert-True ($uninstallProcess.ExitCode -eq 0) "Silent uninstallation completed"
  Assert-True (Test-Path -LiteralPath $stateFile) "Uninstall preserved the Phase 5 user-data file"
  $afterUninstall = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
  Assert-True (
    [Math]::Abs($afterUninstall.state.energy - 63.25) -lt 0.001 -and
    [Math]::Abs($afterUninstall.state.hunger - 12.5) -lt 0.001 -and
    [Math]::Abs($afterUninstall.state.happiness - 91.75) -lt 0.001 -and
    $afterUninstall.windowPosition.x -eq 140 -and
    $afterUninstall.windowPosition.y -eq 160
  ) "Uninstall left saved personality values and window position untouched"

  $leftovers = @(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -eq $appExe -or
    ($_.Name -eq "crashpad_handler.exe" -and $_.CommandLine -like "*$testRoot*")
  })
  Assert-True ($leftovers.Count -eq 0) "No packaged Dash or renderer processes remain"
  $installer = Get-Item -LiteralPath $InstallerPath
  Write-Host ("Installer size: {0:N0} bytes" -f $installer.Length)
  Write-Host "Packaged-runtime verification completed."
}
finally {
  if ($script:appProcess -and -not $script:appProcess.HasExited) {
    try { Stop-PackagedDash } catch { Write-Error $_ }
  }
}
