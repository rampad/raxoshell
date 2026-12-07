#!/bin/bash
# AppImage de RaxoShell para Linux (x86_64 y ARM64), generado desde el Mac. Un solo archivo que funciona en casi
# cualquier distribución: chmod +x RaxoShell-*.AppImage && ./RaxoShell-*.AppImage
# Los módulos nativos opcionales de ssh2 (compilados para macOS) no se incluyen: ssh2 usa sus alternativas en JavaScript.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/gen-licenses.js   # licencias de terceros para la ventana «Acerca de»
mkdir -p dist
rm -f dist/RaxoShell-*.AppImage
for ARCH in x64 arm64; do
  OUT="$HOME/Library/Caches/raxoshell-build-linux-$ARCH"
  rm -rf "$OUT"
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --linux AppImage --$ARCH -c.npmRebuild=false -c.directories.output="$OUT"
  cp "$OUT"/RaxoShell-*.AppImage dist/
done
echo "AppImage:"; ls -lh "$PWD"/dist/RaxoShell-*.AppImage | awk '{print "  " $NF "  (" $5 ")"}'
