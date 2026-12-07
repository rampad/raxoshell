#!/bin/bash
# Empaqueta RaxoShell.app fuera de carpetas sincronizadas con iCloud (que rompen la firma),
# la firma en modo ad-hoc y la instala en ~/Applications.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/gen-licenses.js   # licencias de terceros para la ventana «Acerca de»
OUT="$HOME/Library/Caches/raxoshell-build"
rm -rf "$OUT" "$HOME/Library/Caches/panel-build"
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir --arm64 -c.directories.output="$OUT"
APP="$OUT/mac-arm64/RaxoShell.app"
xattr -cr "$APP"
for f in "$APP"/Contents/Frameworks/*.framework "$APP"/Contents/Frameworks/*.app; do codesign --force --sign - "$f"; done
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/RaxoShell.app"
ditto "$APP" "$HOME/Applications/RaxoShell.app"
# Antes se llamaba «ShellDeck»: quitar esa app (sus datos se migran al abrir RaxoShell; la carpeta antigua se conserva)
rm -rf "$HOME/Applications/ShellDeck.app"
# La app se llamaba «Panel»: quitar la versión antigua (sus datos se migran al abrir RaxoShell).
rm -rf "$HOME/Applications/Panel.app"
echo "Instalada en $HOME/Applications/RaxoShell.app"
