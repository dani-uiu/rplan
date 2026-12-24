#!/bin/sh
# Builds target/rplan-linux-x64.deb from target/release/rplan, with nothing but dpkg-deb.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
root=target/deb
rm -rf "$root"
put() { install -D -m "$1" "$2" "$root/$3"; }
put 755 target/release/rplan usr/bin/rplan
put 644 assets/linux/rplan.desktop usr/share/applications/rplan.desktop
put 644 assets/linux/rplan-mime.xml usr/share/mime/packages/rplan.xml
put 644 assets/rplan.svg usr/share/icons/hicolor/scalable/apps/rplan.svg
put 644 assets/rplan.svg usr/share/icons/hicolor/scalable/mimetypes/application-x-rplan.svg
for f in README.md LICENSE THIRD-PARTY-NOTICES.md; do put 644 "$f" "usr/share/doc/rplan/$f"; done
# The oldest C library that has everything the program asks for.
glibc=$(objdump -T target/release/rplan | sed -n 's/.*GLIBC_\([0-9.]*\).*/\1/p' | sort -Vu | tail -1)
mkdir -p "$root/DEBIAN"
cat > "$root/DEBIAN/control" <<END
Package: rplan
Version: $version
Architecture: amd64
Maintainer: rplan <noreply@github.com>
Homepage: https://github.com/dani-uiu/rplan
Section: office
Priority: optional
Installed-Size: $(du -sk "$root/usr" | cut -f1)
Depends: libc6 (>= ${glibc:-2.31}), libgcc-s1
Recommends: chromium | google-chrome-stable | chromium-browser | microsoft-edge-stable, zenity | kdialog
Description: Fast, plain-text project scheduler
 Gantt charts, critical path, people and costs, in plain .plan files.
 The window is that of a Chromium-based browser; everything stays on the computer.
END
# The desktop's own triggers (shared-mime-info, desktop-file-utils, hicolor-icon-theme) refresh the caches.
dpkg-deb --root-owner-group --build "$root" target/rplan-linux-x64.deb
