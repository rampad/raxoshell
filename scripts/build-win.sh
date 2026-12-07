#!/bin/bash
# Instaladores de RaxoShell para Windows, generados desde el Mac: uno para x64 (Intel/AMD) y otro nativo para ARM64
# (Snapdragon / Surface, Windows en Mac con Parallels o UTM). Por separado, para que cada uno pese la mitad.
# Los módulos nativos opcionales de ssh2 (compilados para macOS) no se incluyen: ssh2 usa sus alternativas en JavaScript.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/gen-licenses.js   # licencias de terceros para la ventana «Acerca de»
mkdir -p dist
rm -f dist/RaxoShell-Setup-*.exe
for ARCH in x64 arm64; do
  OUT="$HOME/Library/Caches/raxoshell-build-win-$ARCH"
  rm -rf "$OUT"
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win nsis --$ARCH -c.npmRebuild=false -c.directories.output="$OUT"
  cp "$OUT"/RaxoShell-Setup-*-"$ARCH".exe dist/
done
rm -rf "$HOME/Library/Caches/raxoshell-build-win"
echo "Instaladores:"; ls -lh "$PWD"/dist/RaxoShell-Setup-*.exe | awk '{print "  " $NF "  (" $5 ")"}'
