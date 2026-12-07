// Empaqueta noVNC (visor VNC, licencia MPL-2.0) en un solo archivo para la ventana de escritorio remoto.
// noVNC detecta con un «await» de nivel superior si se puede decodificar H.264 con WebCodecs; eso no se puede
// empaquetar como script normal, así que esa detección se sustituye por «no» (se usan las codificaciones VNC normales).
// Uso: npm run vendor
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
esbuild.build({
  entryPoints: [path.join(root, 'node_modules/@novnc/novnc/lib/rfb.js')],
  bundle: true, format: 'iife', globalName: 'NoVNC', minify: true, legalComments: 'eof', target: 'chrome120',
  outfile: path.join(root, 'src/renderer/vendor/novnc.js'),
  plugins: [{
    name: 'sin-await-h264',
    setup(b) {
      b.onLoad({ filter: /util[\\/]browser\.js$/ }, async (args) => ({
        contents: fs.readFileSync(args.path, 'utf8').replace(/await\s+_checkWebCodecsH264DecodeSupport\(\)/, 'false'),
        loader: 'js',
      }));
    },
  }],
}).then(() => {
  fs.copyFileSync(path.join(root, 'node_modules/@novnc/novnc/LICENSE.txt'), path.join(root, 'src/renderer/vendor/novnc-LICENSE.txt'));
  console.log('src/renderer/vendor/novnc.js listo');
}).catch(() => process.exit(1));
