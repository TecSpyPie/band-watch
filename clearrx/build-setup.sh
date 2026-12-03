#!/bin/sh
# Builds the standalone ClearRX installer: ClearRX-Setup.exe (ClearRX on its own, no HamShack).
#   sh clearrx/build-setup.sh   (builds ClearRX.exe first if needed) -> clearrx/build/ClearRX-Setup-<version>.exe
# It carries ClearRX.exe inside it and installs ClearRX to C:\BandWatch\ClearRX with desktop and
# Start menu shortcuts, and a Settings > Apps entry. Your settings (clearrx-settings.json) are kept on update.
set -eu
cd "$(dirname "$0")"
VERSION=$(cat VERSION)
BUILD_DATE=$(node -p 'require("../build-info.json").date' 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)

# ClearRX.exe must exist first.
[ -f build/ClearRX.exe ] || sh ./build.sh

# The files exactly as they go in the install folder (C:\BandWatch\ClearRX).
P=build/setup-payload
rm -rf "$P" && mkdir -p "$P"
cp build/ClearRX.exe winres/clearrx.ico README-ClearRX.txt ../LICENSE \
   setup/make-clearrx-shortcuts.ps1 setup/uninstall-clearrx.bat "$P/"
printf '%s\n' "$VERSION" > "$P/clearrx-version.txt"

# The installer exe's icon, version info and no-admin (asInvoker) manifest.
IFS=. read -r MA MI PA <<V
$VERSION
V
sed -e "s/@MA@/$MA/g; s/@MI@/$MI/g; s/@PA@/$PA/g; s/@VERSION@/$VERSION/g; s/@BUILD@/$BUILD_DATE/g" setup/winres/setup.rc.in > build/setup.rc
cp winres/clearrx.ico build/clearrx.ico
cp setup/winres/setup.manifest build/setup.manifest
llvm-rc /nologo /fo build/setup.res build/setup.rc
llvm-cvtres /nologo /machine:x64 /out:setup/rsrc_windows_amd64.syso build/setup.res

rm -f setup/payload.zip
(cd "$P" && zip -qr -9 "$OLDPWD/setup/payload.zip" .)
(cd setup && GOOS=windows GOARCH=amd64 go build -trimpath \
  -ldflags "-s -w -X main.version=$VERSION -X main.buildDate=$BUILD_DATE -H windowsgui" \
  -o "../build/ClearRX-Setup-$VERSION.exe" .)
rm -f setup/rsrc_windows_amd64.syso
echo "Built build/ClearRX-Setup-$VERSION.exe $VERSION ($BUILD_DATE)"
