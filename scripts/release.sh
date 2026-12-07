#!/bin/bash
# Publica una versión nueva de RaxoShell con GitHub Actions:
#   npm run release 0.3.0                 (GitHub genera las notas a partir de los commits)
#   npm run release 0.3.0 notas.md        (con tus propias notas; se guardan en docs/releases/v0.3.0.md)
# Sube el número de versión, hace commit, crea la etiqueta v0.3.0 y la sube. GitHub Actions compila en macOS, Windows y
# Linux reales, comprueba que la app arranca en cada uno y publica la versión (.github/workflows/release.yml).
# Para compilar y publicar todo desde este Mac: npm run release:local.
set -euo pipefail
cd "$(dirname "$0")/.."

V="${1:-}"
NOTES="${2:-}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Uso: npm run release <versión> [notas.md]   (por ejemplo 0.3.0)"; exit 1; }
[ -z "$NOTES" ] || [ -f "$NOTES" ] || { echo "No existe el archivo de notas: $NOTES"; exit 1; }
[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "Publica desde la rama main"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Hay cambios sin guardar en git: haz commit antes de publicar"; exit 1; }
git fetch -q --tags origin
git rev-parse "v$V" >/dev/null 2>&1 && { echo "La versión v$V ya existe"; exit 1; }
CUR=$(node -p "require('./package.json').version")
node -e "
const [a, b] = [process.argv[1], process.argv[2]].map((v) => v.split('.').map(Number));
for (let i = 0; i < 3; i++) { if (a[i] > b[i]) process.exit(0); if (a[i] < b[i]) break; }
console.error('La versión nueva tiene que ser mayor que la actual (' + process.argv[2] + ')'); process.exit(1);" "$V" "$CUR"

echo "== RaxoShell $CUR → $V"
node -e "const fs=require('fs');const p=require('./package.json');p.version='$V';fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
node -e "const fs=require('fs');const f='package-lock.json';if(fs.existsSync(f)){const l=require('./'+f);l.version='$V';if(l.packages&&l.packages['']) l.packages[''].version='$V';fs.writeFileSync(f,JSON.stringify(l,null,2)+'\n')}"
git add package.json package-lock.json
if [ -n "$NOTES" ]; then
  mkdir -p docs/releases
  cp "$NOTES" "docs/releases/v$V.md"
  git add "docs/releases/v$V.md"
fi
git commit -q -m "Versión $V"
git tag -a "v$V" -m "RaxoShell $V"
git push -q origin main "v$V"

REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
echo "== Etiqueta v$V subida. GitHub Actions está compilando (unos 15 minutos):"
echo "   https://github.com/$REPO/actions"
echo "   Para seguirlo aquí: gh run watch -R $REPO \$(gh run list -R $REPO -w 'Compilar y publicar' -L 1 --json databaseId -q '.[0].databaseId')"
