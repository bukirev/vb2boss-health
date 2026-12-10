# Generates PWA icons locally with GDI+. No external assets.
# Usage: powershell -ExecutionPolicy Bypass -File tools/gen-icons.ps1
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$outDir = Join-Path $root "public\icons"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-GradientBrush([System.Drawing.RectangleF]$rect) {
    $brush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 110, 240, 191),
        [System.Drawing.Color]::FromArgb(255, 58, 167, 255),
        [single]45
    )
    return $brush
}

function Get-RoundedRectPath([System.Drawing.RectangleF]$rect, [single]$radius) {
    $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-Icon([int]$size, [string]$file, [bool]$maskable) {
    $bmp = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $bgRect = [System.Drawing.RectangleF]::new(0, 0, [single]$size, [single]$size)
    if ($maskable) {
        $bgBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 7, 13, 24))
        $g.FillRectangle($bgBrush, $bgRect)
        $bgBrush.Dispose()
    } else {
        $bgPath = Get-RoundedRectPath $bgRect ([single]($size * 0.225))
        $bgBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 7, 13, 24))
        $g.FillPath($bgBrush, $bgPath)
        $bgBrush.Dispose()
        $bgPath.Dispose()
    }

    # Soft glow under the orb.
    $glowSize = [single]($size * 0.66)
    $glowOffset = [single](($size - $glowSize) / 2)
    $glowRect = [System.Drawing.RectangleF]::new($glowOffset, $glowOffset, $glowSize, $glowSize)
    $glowPath = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $glowPath.AddEllipse($glowRect)
    $glowGradient = [System.Drawing.Drawing2D.PathGradientBrush]::new($glowPath)
    $glowGradient.CenterColor = [System.Drawing.Color]::FromArgb(110, 58, 167, 255)
    $glowGradient.SurroundColors = [System.Drawing.Color[]]@([System.Drawing.Color]::FromArgb(0, 58, 167, 255))
    $g.FillEllipse($glowGradient, $glowRect)
    $glowGradient.Dispose()
    $glowPath.Dispose()

    # Gradient orb.
    $orbSize = [single]($size * 0.56)
    $orbOffset = [single](($size - $orbSize) / 2)
    $orbRect = [System.Drawing.RectangleF]::new($orbOffset, $orbOffset, $orbSize, $orbSize)
    $orbBrush = New-GradientBrush $orbRect
    $g.FillEllipse($orbBrush, $orbRect)
    $orbBrush.Dispose()

    # Specular highlight.
    $shineW = [single]($size * 0.18)
    $shineH = [single]($shineW * 0.72)
    $shineRect = [System.Drawing.RectangleF]::new(
        [single]($size * 0.32),
        [single]($size * 0.28),
        $shineW,
        $shineH
    )
    $shineBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(70, 255, 255, 255))
    $g.FillEllipse($shineBrush, $shineRect)
    $shineBrush.Dispose()

    # Pulse line.
    $penWidth = [single]([Math]::Max(2, $size * 0.058))
    $pen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 6, 18, 31), $penWidth)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $points = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new([single]($size * 0.20), [single]($size * 0.52)),
        [System.Drawing.PointF]::new([single]($size * 0.36), [single]($size * 0.52)),
        [System.Drawing.PointF]::new([single]($size * 0.43), [single]($size * 0.32)),
        [System.Drawing.PointF]::new([single]($size * 0.55), [single]($size * 0.70)),
        [System.Drawing.PointF]::new([single]($size * 0.63), [single]($size * 0.47)),
        [System.Drawing.PointF]::new([single]($size * 0.80), [single]($size * 0.47))
    )
    $g.DrawLines($pen, $points)
    $pen.Dispose()

    $g.Dispose()
    $target = Join-Path $outDir $file
    $bmp.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host ("  {0} ({1}x{1})" -f $file, $size)
}

Write-Host "Generating icons..."
New-Icon 192 "icon-192.png" $false
New-Icon 512 "icon-512.png" $false
New-Icon 192 "icon-maskable-192.png" $true
New-Icon 512 "icon-maskable-512.png" $true
New-Icon 180 "apple-touch-icon.png" $true
New-Icon 32 "favicon-32.png" $false
Write-Host "Done: $outDir"
