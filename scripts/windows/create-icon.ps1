param(
  [string]$SourceImage = "docs/assets/dash-character-reference.png",
  [string]$OutputIcon = "build/icon.ico"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$sourcePath = [System.IO.Path]::GetFullPath($SourceImage)
$outputPath = [System.IO.Path]::GetFullPath($OutputIcon)
if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
  throw "Approved Dash character artwork was not found: $sourcePath"
}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outputPath) | Out-Null

$source = [System.Drawing.Image]::FromFile($sourcePath)
$bitmap = [System.Drawing.Bitmap]::new(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$iconHandle = [IntPtr]::Zero
$stream = $null
try {
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  # Fit the approved image without drawing, recolouring or retouching Dash.
  $scale = [Math]::Min(256.0 / $source.Width, 256.0 / $source.Height)
  $width = [Math]::Max(1, [int][Math]::Round($source.Width * $scale))
  $height = [Math]::Max(1, [int][Math]::Round($source.Height * $scale))
  $destination = [System.Drawing.Rectangle]::new(
    [int][Math]::Floor((256 - $width) / 2),
    [int][Math]::Floor((256 - $height) / 2),
    $width,
    $height
  )
  $graphics.DrawImage($source, $destination, 0, 0, $source.Width, $source.Height, [System.Drawing.GraphicsUnit]::Pixel)

  $iconHandle = $bitmap.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($iconHandle)
  $stream = [System.IO.File]::Create($outputPath)
  $icon.Save($stream)
  $stream.Flush()
  $icon.Dispose()
}
finally {
  if ($stream) { $stream.Dispose() }
  if ($iconHandle -ne [IntPtr]::Zero) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class DashIconNativeMethods {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool DestroyIcon(IntPtr handle);
}
"@
    [void][DashIconNativeMethods]::DestroyIcon($iconHandle)
  }
  $graphics.Dispose()
  $bitmap.Dispose()
  $source.Dispose()
}

if (-not (Test-Path -LiteralPath $outputPath -PathType Leaf) -or (Get-Item $outputPath).Length -lt 1024) {
  throw "Windows icon generation failed: $outputPath"
}
Write-Host "Generated $outputPath from the approved Dash character reference."
