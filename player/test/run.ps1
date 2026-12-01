# Runs the player on a real Windows runner and screenshots each mode.
$ErrorActionPreference = "Stop"
$env:SCRLAB_LOG = "$PWD\out\player.log"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($path, $rect) {
  $bmp = New-Object System.Drawing.Bitmap $rect.Width, $rect.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($rect.Location, [System.Drawing.Point]::Empty, $rect.Size)
  $bmp.Save($path); $g.Dispose(); $bmp.Dispose()
}
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
New-Item -ItemType Directory -Force out | Out-Null
"screen: $($screen.Width)x$($screen.Height)" | Tee-Object out/log.txt

foreach ($name in @("test", "empty", "long")) {
  $p = Start-Process -FilePath "$PWD\$name.scr" -ArgumentList "/s" -PassThru
  Start-Sleep -Seconds 4;  Shot "out/${name}_s_a.png" $screen
  Start-Sleep -Seconds 6;  Shot "out/${name}_s_b.png" $screen
  $alive = -not $p.HasExited
  "${name} /s alive after 10s: $alive" | Tee-Object -Append out/log.txt
  if ($alive) { Stop-Process -Id $p.Id -Force }
}

# /p: preview inside a parent window, like the Screen Saver Settings monitor
$form = New-Object System.Windows.Forms.Form
$form.Text = "preview host"; $form.ClientSize = New-Object System.Drawing.Size 320, 240
$form.StartPosition = "Manual"; $form.Location = New-Object System.Drawing.Point 40, 40; $form.TopMost = $true
$form.Show(); [System.Windows.Forms.Application]::DoEvents()
$p = Start-Process -FilePath "$PWD\test.scr" -ArgumentList "/p $($form.Handle.ToInt64())" -PassThru
for ($i = 0; $i -lt 60; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
$r = $form.RectangleToScreen($form.ClientRectangle); Shot "out/test_p.png" $r
"test /p alive: $(-not $p.HasExited)" | Tee-Object -Append out/log.txt
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool DestroyWindow(System.IntPtr h);'
$h = $form.Handle
$form.Close(); $form.Dispose()
"host window still exists after Close: $([W.U]::IsWindow($h))" | Tee-Object -Append out/log.txt
for ($i = 0; $i -lt 30; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
"test /p exited after parent closed: $($p.HasExited)" | Tee-Object -Append out/log.txt
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }

Get-Content out/player.log | Tee-Object -Append out/log.txt
