<div align="center">

<img src="src/renderer/icon.png" width="96" alt="RaxoShell">

# RaxoShell

**Tus servidores Linux y Windows en una sola app de escritorio: monitorización, terminales, archivos, Docker, bases de datos y copias de seguridad.**

Sin agentes: todo va por SSH con las herramientas que ya tiene el servidor. **No se instala nada en tus servidores.**

[![Última versión](https://img.shields.io/github/v/release/rampad/raxoshell?label=versi%C3%B3n)](https://github.com/rampad/raxoshell/releases/latest)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-escritorio-555)

**[⬇️ Descargar](https://github.com/rampad/raxoshell/releases/latest)** · [raxorin.com/raxoshell](https://raxorin.com/raxoshell/) · **Español** · [English](README.en.md)

<img src="docs/screenshots/overview.jpg" alt="Vista general de RaxoShell" width="900">

</div>

---

## Por qué RaxoShell

- **Agentless de verdad.** Las métricas salen de `/proc`, `df` y `ps`; los archivos, de `find`, `stat` y `tar`; las copias, de `tar`, `gzip` y `pg_dump`. Nada que instalar, nada que mantener en el servidor.
- **Todo en un sitio.** Lo que normalmente reparte entre Termius, un panel web, un cliente SQL, Portainer y scripts de backup.
- **Tus datos no salen de tu equipo.** Contraseñas y claves cifradas con el almacén seguro del sistema (Llavero de macOS, DPAPI de Windows o el llavero de Linux). Sin cuentas ni nube.
- **Linux y Windows.** Se conecta a servidores Linux y a Windows con OpenSSH; la app funciona en macOS, Windows y Linux.
- **Postgres y Redis por túnel SSH.** Los puertos 5432 / 6379 no tienen que estar abiertos.

## Funciones

| | |
|---|---|
| 📊 **Monitorización** | CPU, RAM, swap, disco, carga y red de todos los servidores; historial de 30 días; alertas con notificaciones del sistema; diagnóstico de la causa probable cuando se pierde la conexión. |
| 🖥️ **Terminales** | SSH con pestañas y paneles (hasta 4 × 3), ventana aparte o modo «solo terminal», eco predictivo para conexiones lentas, escribir en todas a la vez, 10 temas. |
| 📁 **Archivos** | Explorador remoto con editor (resaltado, buscar, guardar), subir arrastrando, descargar carpetas, permisos, sudo opcional, uso de disco tipo `ncdu`. |
| 🐳 **Docker** | Contenedores, stacks de Compose, imágenes, volúmenes, logs en vivo, `exec`, inspección y limpieza. |
| ⚙️ **Sistema** | Servicios systemd, procesos (árbol, señales), tareas programadas (cron y timers), usuarios y grupos, sudo y claves SSH, revisión de seguridad. |
| 🗄️ **Bases de datos** | Postgres (explorador de tablas, editor SQL, edición de filas) y Redis (claves por tipo, consola). |
| 💾 **Copias de seguridad** | Imagen completa del servidor, carpetas, bases de datos (también en contenedores) o volúmenes Docker → al ordenador, a S3 o a otro servidor. Cifradas en tu equipo (AES-256-GCM), incrementales, programadas, con retención y restauración (archivos, bases de datos o la imagen entera en otro servidor). |
| 🪟 **Servidores Windows** | Windows 10/11 y Windows Server con OpenSSH: terminal (PowerShell), métricas, archivos por SFTP, procesos y servicios de Windows, y su Escritorio remoto (RDP) por el túnel SSH. |
| 🔗 **Red** | Túneles SSH con reconexión, servidor de salto (ProxyJump), importar desde `~/.ssh/config`. |
| 🖼️ **Escritorio remoto** | Visor VNC integrado (directo o a través de un servidor) y escritorios Windows por RDP con túnel automático (Windows App en Mac, el cliente de Windows o Remmina en Linux). |
| 🔌 **Conexiones** | Reconexión automática, diagnóstico de caídas y botón *Desconectar* para dejar un servidor en pausa sin reintentos. |
| ⚡ **Comandos** | Fragmentos guardados y ejecución en varios servidores a la vez. |
| 👤 **Perfiles** | Grupos de servidores separados (trabajo, clientes…), PIN opcional, Touch ID en Mac, bloqueo automático. |
| 🔑 **Llavero SSH** | Generar, importar e instalar claves (como `ssh-copy-id`), compartidas o por perfil. |

<table>
<tr>
<td><img src="docs/screenshots/server.jpg" alt="Resumen de un servidor"></td>
<td><img src="docs/screenshots/terminal.jpg" alt="Terminal SSH"></td>
</tr>
<tr>
<td align="center"><sub>Resumen de un servidor</sub></td>
<td align="center"><sub>Terminal SSH</sub></td>
</tr>
</table>

## Instalación

Descarga la **[última versión](https://github.com/rampad/raxoshell/releases/latest)** (también en [raxorin.com/raxoshell](https://raxorin.com/raxoshell/), que recomienda la de tu equipo) o compílala tú (ver [Desarrollo](#desarrollo)).

| Sistema | Archivo |
|---|---|
| macOS (Apple Silicon) | `RaxoShell-<versión>-mac-arm64.zip` |
| macOS (Intel) | `RaxoShell-<versión>-mac-x64.zip` |
| Windows x64 (Intel / AMD) | `RaxoShell-Setup-<versión>-x64.exe` |
| Windows ARM64 (Snapdragon, Surface, Windows en Mac) | `RaxoShell-Setup-<versión>-arm64.exe` |
| Linux x86_64 | `RaxoShell-<versión>-x86_64.AppImage` |
| Linux ARM64 | `RaxoShell-<versión>-arm64.AppImage` |

> Las versiones aún no están firmadas con un certificado de pago, así que la primera vez:
> - **macOS:** descomprime y mueve RaxoShell a *Aplicaciones*. Si dice que no puede verificarla: *Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente*.
> - **Windows:** SmartScreen avisa de «editor desconocido»: *Más información → Ejecutar de todas formas*. Se instala sin permisos de administrador.
> - **Linux:** `chmod +x RaxoShell-*.AppImage` y ábrelo.
>
> Después, RaxoShell avisa de las versiones nuevas y se actualiza cuando tú lo decides.

**Requisitos de los servidores:** Linux con SSH (pensado para Ubuntu / Debian; probado en Ubuntu 24.04) o Windows con OpenSSH Server (probado en Windows 11). Si una acción necesita privilegios y tu usuario no tiene `sudo` sin contraseña, RaxoShell la pide y la guarda solo en memoria.

## Desarrollo

Requiere Node.js 20+.

```bash
npm install        # dependencias (y marca el Electron de desarrollo como «RaxoShell Dev»)
npm start          # abrir en modo desarrollo
npm run dist       # macOS: empaqueta, firma ad-hoc e instala en ~/Applications/RaxoShell.app
npm run dist:win   # Windows: genera dist/RaxoShell-Setup-<versión>-{x64,arm64}.exe (desde el Mac)
npm run dist:linux # Linux: genera dist/RaxoShell-<versión>-{x86_64,arm64}.AppImage (desde el Mac)
npm run vendor     # recompila el visor VNC (noVNC) en src/renderer/vendor/novnc.js
npm run release 0.3.0 notas.md   # publica una versión: GitHub Actions compila en Mac, Windows y Linux reales, prueba que arranca y la publica
npm run release:local 0.3.0      # lo mismo, pero compilando todo en este Mac
```

### Estructura

```
src/
  main/            proceso principal (Node)
    ssh.js         conexiones SSH, salto (ProxyJump), huellas
    remote.js      lo que se ejecuta en los servidores Linux (métricas, Docker, usuarios, cron…)
    winhost.js     servidores Windows: detección, métricas, procesos y servicios con PowerShell
    winfiles.js    archivos de servidores Windows por SFTP
    updater.js     aviso de versiones nuevas e instalación a petición del usuario
    store.js       configuración y secretos cifrados (safeStorage)
    backups/       motor de copias: tar incremental, cifrado, S3 (SigV4), restauración
    main.js        ventanas, IPC, programador, bandeja / barra de menús
  renderer/        interfaz sin framework (HTML + CSS + JS), xterm.js y noVNC
  i18n/            traducciones (clave = texto en español; inglés en en.js)
scripts/           compilación para macOS, Mac App Store, Windows y Linux; publicación (release.sh)
docs/              manual completo, API de comentarios, capturas
```

### Traducciones

Los textos se escriben en español con `_t('Texto', ...args)`; la traducción inglesa va en `src/i18n/en.js`. En Windows y Linux, los textos pensados para Mac («Mac», ⌘, Finder…) se adaptan solos.

## Actualizaciones

RaxoShell avisa cuando hay una versión nueva (lo consulta en GitHub al abrirse y cada 12 horas; se puede desactivar en
Ajustes). **Nunca se instala sola:** el usuario elige «Actualizar ahora», «Más tarde» u «Omitir esta versión». En Windows
se ejecuta el instalador en silencio; en macOS se sustituye la app; en Linux, el AppImage. Antes de instalar se comprueban el tamaño, la huella
SHA-256 que publica GitHub y, en Mac, el identificador y la firma de la app.

## Seguridad y privacidad

- Credenciales cifradas con `safeStorage` (Llavero de macOS, DPAPI de Windows, llavero de Linux vía libsecret); nunca en texto plano.
- La huella SSH de cada servidor se fija en la primera conexión: si cambia, RaxoShell no se conecta.
- Las copias cifradas se cifran **en tu equipo** antes de subirlas: ni S3 ni el servidor de destino ven su contenido.
- RaxoShell no envía tus datos a ningún sitio; solo consulta en GitHub si hay versiones nuevas (desactivable). Los comentarios / reportes de errores son opcionales y muestran lo que se envía antes de mandarlo.

## Apoya el proyecto

RaxoShell es un proyecto independiente. Si te ahorra tiempo, puedes apoyarlo en **[GitHub Sponsors](https://github.com/sponsors/rampad)** ❤️ — los sponsors aparecen en la ventana *Acerca de* de la app.

## Créditos y licencias

Creado por **[Benjamin (@rampad)](https://github.com/rampad)**. Software libre bajo la **[licencia MIT](LICENSE)**: úsalo, modifícalo y compártelo, también con fines comerciales.

RaxoShell se apoya en [Electron](https://www.electronjs.org/), [xterm.js](https://xtermjs.org/), [ssh2](https://github.com/mscdex/ssh2), [noVNC](https://novnc.com/), [node-postgres](https://node-postgres.com/), [ioredis](https://github.com/redis/ioredis) e iconos de estilo [Lucide](https://lucide.dev/). La lista completa de componentes de código abierto, con sus licencias, está en la app (*Ajustes → Acerca de → Licencias*) y se genera con `npm run licenses`. Los créditos, colaboradores y sponsors se editan en [`src/about.json`](src/about.json).

## Documentación

El [manual completo](docs/MANUAL.md) detalla cada función, los atajos de teclado, los servidores Windows, las diferencias de las versiones de Windows y Linux y la compilación para la Mac App Store.
