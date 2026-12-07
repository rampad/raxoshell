#!/bin/bash
# Compila RaxoShell para la Mac App Store (sandbox, Electron MAS, binario universal Intel + Apple Silicon).
#
# Requisitos (cuenta de Apple Developer de pago):
#   - Certificados en el Llavero: «Apple Distribution» (o «3rd Party Mac Developer Application»)
#     y «Mac Installer Distribution» (o «3rd Party Mac Developer Installer»).
#   - Un App ID con el identificador de la app y un perfil de aprovisionamiento «Mac App Store».
#
# Uso:
#   TEAM_ID=ABCDE12345 BUNDLE_ID=com.tunombre.raxoshell PROFILE=~/Downloads/RaxoShell_MAS.provisionprofile scripts/build-mas.sh
#   … dev   → compila «mas-dev» para probar en tu Mac con un perfil de desarrollo (no se sube a Apple)
#
# Resultado: un .pkg en ~/Library/Caches/raxoshell-mas que se sube con la app Transporter.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${TEAM_ID:?Falta TEAM_ID (tu Team ID de Apple Developer, 10 caracteres)}"
: "${BUNDLE_ID:?Falta BUNDLE_ID (por ejemplo com.tunombre.raxoshell)}"
: "${PROFILE:?Falta PROFILE (ruta al .provisionprofile)}"
PROFILE="${PROFILE/#\~/$HOME}"
[ -f "$PROFILE" ] || { echo "No existe el perfil $PROFILE"; exit 1; }

TARGET=mas
[ "${1:-}" = "dev" ] && TARGET=mas-dev

# Fuera de carpetas sincronizadas con iCloud (rompen la firma)
OUT="$HOME/Library/Caches/raxoshell-mas"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
rm -rf "$OUT"

# Grupo de aplicación con el Team ID real (Electron lo usa para comunicar sus procesos)
sed "s/TEAM_ID\.com\.raxoshell\.app/$TEAM_ID.$BUNDLE_ID/" build/entitlements.mas.plist > "$TMP/entitlements.mas.plist"

npx electron-builder --mac "$TARGET" --universal \
  -c.directories.output="$OUT" \
  -c.appId="$BUNDLE_ID" \
  -c.mas.provisioningProfile="$PROFILE" \
  -c.mas.entitlements="$TMP/entitlements.mas.plist" \
  -c.mas.extendInfo.ElectronTeamID="$TEAM_ID" \
  ${MAS_IDENTITY:+-c.mas.identity="$MAS_IDENTITY"}

echo
echo "Listo en $OUT"
ls "$OUT"
if [ "$TARGET" = "mas" ]; then
  echo "Sube el .pkg con la app Transporter (Mac App Store) o: xcrun altool --upload-app -t macos -f <pkg> …"
fi
