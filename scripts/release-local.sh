#!/bin/bash
# Publica una versión nueva de RaxoShell en GitHub:
#   npm run release:local 0.2.0           (las notas se generan a partir de los commits)
#   npm run release:local 0.2.0 notas.md  (con tus propias notas)
# Todo en este Mac. Lo normal es npm run release, que compila en GitHub Actions (scripts/release.sh).
# Sube el número de versión, compila macOS (zip), Windows (x64 y ARM64) y Linux (AppImage x86_64 y ARM64), crea la etiqueta v0.2.0 y la versión
# en GitHub con los archivos. Las apps instaladas lo verán en su próxima comprobación y el usuario decidirá si actualiza.
set -euo pipefail
cd "$(dirname "$0")/.."

V="${1:-}"
NOTES="${2:-}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Uso: npm run release:local <versión> [notas.md]   (por ejemplo 0.2.0)"; exit 1; }
[ -z "$NOTES" ] || [ -f "$NOTES" ] || { echo "No existe el archivo de notas: $NOTES"; exit 1; }
[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "Publica desde la rama main"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Hay cambios sin guardar en git: haz commit antes de publicar"; exit 1; }
git rev-parse "v$V" >/dev/null 2>&1 && { echo "La versión v$V ya existe"; exit 1; }
CUR=$(node -p "require('./package.json').version")
node -e "
const [a, b] = [process.argv[1], process.argv[2]].map((v) => v.split('.').map(Number));
for (let i = 0; i < 3; i++) { if (a[i] > b[i]) process.exit(0); if (a[i] < b[i]) break; }
console.error('La versión nueva tiene que ser mayor que la actual (' + process.argv[2] + ')'); process.exit(1);" "$V" "$CUR"

echo "== RaxoShell $CUR → $V"
node -e "const fs=require('fs');const p=require('./package.json');p.version='$V';fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
node -e "const fs=require('fs');const f='package-lock.json';if(fs.existsSync(f)){const l=require('./'+f);l.version='$V';if(l.packages&&l.packages['']) l.packages[''].version='$V';fs.writeFileSync(f,JSON.stringify(l,null,2)+'\n')}"

echo "== macOS"
./scripts/build-mac.sh
mkdir -p dist
rm -f dist/RaxoShell-*-mac-*.zip
ditto -c -k --sequesterRsrc --keepParent "$HOME/Library/Caches/raxoshell-build/mac-arm64/RaxoShell.app" "dist/RaxoShell-$V-mac-arm64.zip"

echo "== Windows"
./scripts/build-win.sh

echo "== Linux"
./scripts/build-linux.sh

FILES=("dist/RaxoShell-$V-mac-arm64.zip" "dist/RaxoShell-Setup-$V-x64.exe" "dist/RaxoShell-Setup-$V-arm64.exe" "dist/RaxoShell-$V-x86_64.AppImage" "dist/RaxoShell-$V-arm64.AppImage")
for f in "${FILES[@]}"; do [ -f "$f" ] || { echo "Falta $f"; exit 1; }; done

echo "== GitHub"
git add package.json package-lock.json
git commit -q -m "Versión $V"
git tag -a "v$V" -m "RaxoShell $V"
git push -q origin main "v$V"
if [ -n "$NOTES" ]; then
  gh release create "v$V" "${FILES[@]}" --title "RaxoShell $V" --notes-file "$NOTES"
else
  gh release create "v$V" "${FILES[@]}" --title "RaxoShell $V" --generate-notes
fi
echo "== Publicada: https://github.com/$(gh repo view --json nameWithOwner -q .nameWithOwner)/releases/tag/v$V"
