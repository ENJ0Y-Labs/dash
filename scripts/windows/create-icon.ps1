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
$pngStream = [System.IO.MemoryStream]::new()
$fileStream = $null
$writer = $null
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
  $bitmap.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBytes = $pngStream.ToArray()

  # Write a standards-compliant ICO directory with a 256x256 PNG-backed frame.
  $fileStream = [System.IO.File]::Create($outputPath)
  $writer = [System.IO.BinaryWriter]::new($fileStream)
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]1)
  $writer.Write([byte]0) # 256 pixels is encoded as zero in ICO directory entries.
  $writer.Write([byte]0)
  $writer.Write([byte]0)
  $writer.Write([byte]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]32)
  $writer.Write([UInt32]$pngBytes.Length)
  $writer.Write([UInt32]22)
  $writer.Write($pngBytes)
  $writer.Flush()
}
finally {
  if ($writer) { $writer.Dispose() }
  if ($fileStream) { $fileStream.Dispose() }
  $pngStream.Dispose()
  $graphics.Dispose()
  $bitmap.Dispose()
  $source.Dispose()
}

if (-not (Test-Path -LiteralPath $outputPath -PathType Leaf) -or (Get-Item $outputPath).Length -lt 1024) {
  throw "Windows icon generation failed: $outputPath"
}
Write-Host "Generated $outputPath from the approved Dash character reference."
