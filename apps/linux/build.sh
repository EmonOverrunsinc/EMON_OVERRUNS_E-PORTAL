#!/bin/bash
# Builds the Ubuntu / Debian package: dist/emon-overruns-e-portal_<version>_amd64.deb
# The app is the same code as the Windows app (apps/windows: main.js, preload.js, updater.js and the pages); only the
# version and the package come from here. Needs Node.js, dpkg-deb and `npm install` in apps/windows first.
# Works on Linux (Ubuntu, or GitHub Actions' ubuntu runner).
set -euo pipefail
cd "$(dirname "$0")"
WIN=../windows
VERSION=$(node -p "require('./package.json').version")
ELECTRON=$(node -p "require('$WIN/node_modules/electron/package.json').version")
PKG=emon-overruns-e-portal
rm -rf build dist
mkdir -p build/app dist
cp "$WIN"/{main.js,preload.js,updater.js,loading.html,offline.html,icon.png} build/app/
cp package.json sane.js print.js build/app/
"$WIN/node_modules/.bin/electron-packager" build/app "e-portal" --platform=linux --arch=x64 --electron-version="$ELECTRON" \
  --out=build --overwrite --asar --executable-name="e-portal" --app-version="$VERSION" --app-copyright="EMON OVERRUNS"
APP=build/e-portal-linux-x64
# English screens only: Chromium uses en-US when a language file is missing, and the package is smaller
find "$APP/locales" -type f ! -name 'en-US.pak' -delete

ROOT=build/deb
mkdir -p "$ROOT/opt" "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/usr/share/icons/hicolor/256x256/apps" \
  "$ROOT/etc/apparmor.d" "$ROOT/DEBIAN"
cp -a "$APP" "$ROOT/opt/$PKG"
# electron-packager leaves its folder readable by the builder only: every user of the computer must be able to start it
chmod -R u+rwX,go+rX,go-w "$ROOT/opt/$PKG"
chmod 4755 "$ROOT/opt/$PKG/chrome-sandbox"
ln -s "/opt/$PKG/e-portal" "$ROOT/usr/bin/$PKG"
install -m 644 "$PKG.desktop" "$ROOT/usr/share/applications/$PKG.desktop"
install -m 644 "$WIN/icon.png" "$ROOT/usr/share/icons/hicolor/256x256/apps/$PKG.png"
install -D -m 644 "$PKG.metainfo.xml" "$ROOT/usr/share/metainfo/$PKG.metainfo.xml"
install -m 644 apparmor-profile "$ROOT/etc/apparmor.d/$PKG"
install -m 755 postinst postrm "$ROOT/DEBIAN/"
SIZE=$(du -sk --exclude=DEBIAN "$ROOT" | cut -f1)
cat > "$ROOT/DEBIAN/control" <<CONTROL
Package: $PKG
Version: $VERSION
Section: office
Priority: optional
Architecture: amd64
Installed-Size: $SIZE
Maintainer: EMON OVERRUNS <emonoverruns@gmail.com>
Homepage: https://www.emonoverruns.online
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libnotify4, libxss1, libxtst6, xdg-utils, libatspi2.0-0t64 | libatspi2.0-0, libuuid1, libsecret-1-0, libasound2t64 | libasound2, libgbm1, libdrm2, libxkbcommon0, sane-utils, sane-airscan, cups-client
Recommends: ipp-usb, libsane-hpaio
Description: EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE, the business portal in its own window
 The live EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE (www.emonoverruns.online) in its own window,
 with printing, scanning, downloads to the Downloads folder and update notices.
CONTROL
dpkg-deb --root-owner-group -Zxz --build "$ROOT" "dist/${PKG}_${VERSION}_amd64.deb"
ls -l dist/*.deb
