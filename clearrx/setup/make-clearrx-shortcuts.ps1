# Creates (or with -Remove, deletes) the ClearRX by M3VRV & King Coder shortcuts.
param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [switch]$Remove
)
$ErrorActionPreference = "Stop"
$name = "ClearRX by M3VRV"
$desktop = [Environment]::GetFolderPath("Desktop")
$menu = Join-Path ([Environment]::GetFolderPath("Programs")) $name
$exe = Join-Path $InstallDir "ClearRX.exe"
$icon = Join-Path $InstallDir "clearrx.ico"
$uninstall = Join-Path $InstallDir "uninstall-clearrx.bat"

if ($Remove) {
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $desktop "$name.lnk")
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $menu
  exit 0
}

$shell = New-Object -ComObject WScript.Shell
function New-Shortcut([string]$path, [string]$target, [string]$description, [string]$iconFile = $icon) {
  $s = $shell.CreateShortcut($path)
  $s.TargetPath = $target
  $s.WorkingDirectory = $InstallDir
  $s.IconLocation = "$iconFile,0"
  $s.WindowStyle = 1
  $s.Description = $description
  $s.Save()
}

New-Item -ItemType Directory -Force -Path $menu | Out-Null
New-Shortcut (Join-Path $desktop "$name.lnk") $exe "Open ClearRX by M3VRV & King Coder, the radio audio processor"
New-Shortcut (Join-Path $menu "$name.lnk") $exe "Open ClearRX by M3VRV & King Coder, the radio audio processor"
if (Test-Path $uninstall) {
  New-Shortcut (Join-Path $menu "Uninstall ClearRX.lnk") $uninstall "Remove ClearRX by M3VRV & King Coder" $icon
}
exit 0
