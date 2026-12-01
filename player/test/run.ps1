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
# .scr files opened through the shell always get "/S" (the file type's open verb),
# so start them directly to pass our own arguments
function Run($file, $args_) {
  $si = New-Object System.Diagnostics.ProcessStartInfo $file, $args_
  $si.UseShellExecute = $false
  return [System.Diagnostics.Process]::Start($si)
}
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
New-Item -ItemType Directory -Force out | Out-Null
"screen: $($screen.Width)x$($screen.Height)" | Tee-Object out/log.txt

foreach ($name in @("test", "empty", "long")) {
  $p = Run "$PWD\$name.scr" "/s"
  Start-Sleep -Seconds 4;  Shot "out/${name}_s_a.png" $screen
  Start-Sleep -Seconds 6;  Shot "out/${name}_s_b.png" $screen
  $alive = -not $p.HasExited
  "${name} /s alive after 10s: $alive" | Tee-Object -Append out/log.txt
  if ($alive) { Stop-Process -Id $p.Id -Force }
}

(New-Object -ComObject Shell.Application).MinimizeAll(); Start-Sleep -Seconds 1
# /p: preview inside a parent window, like the Screen Saver Settings monitor
$form = New-Object System.Windows.Forms.Form
$form.Text = "preview host"; $form.ClientSize = New-Object System.Drawing.Size 320, 240
$form.StartPosition = "Manual"; $form.Location = New-Object System.Drawing.Point 40, 40; $form.TopMost = $true
$form.Show(); $form.Activate(); $form.BringToFront(); [System.Windows.Forms.Application]::DoEvents()
$p = Run "$PWD\test.scr" "/p $($form.Handle.ToInt64())"
for ($i = 0; $i -lt 60; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
$r = $form.RectangleToScreen($form.ClientRectangle); Shot "out/test_p.png" $r; Shot "out/test_p_desktop.png" $screen
"test /p alive: $(-not $p.HasExited)" | Tee-Object -Append out/log.txt
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool DestroyWindow(System.IntPtr h);'
$h = $form.Handle
$form.Close(); $form.Dispose()
"host window still exists after Close: $([W.U]::IsWindow($h))" | Tee-Object -Append out/log.txt
for ($i = 0; $i -lt 30; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
"test /p exited after parent closed: $($p.HasExited)" | Tee-Object -Append out/log.txt
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }

Get-Content out/player.log | Tee-Object -Append out/log.txt
