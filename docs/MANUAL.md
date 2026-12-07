# RaxoShell · Manual

> Guía completa de funciones y detalles técnicos. Para una presentación rápida, mira el [README](../README.md).

> Antes se llamaba ShellDeck (y antes, Panel). Al abrir RaxoShell por primera vez se trasladan los servidores, el
> llavero, el historial y los ajustes; macOS pide una vez permiso para leer la clave antigua del Llavero.

App de escritorio para macOS, Windows y Linux para administrar tus servidores Linux (pensada para Ubuntu/Debian) y Windows:

- **Vista general**: estado, CPU, RAM y disco de todos los servidores.
- **Resumen** por servidor: CPU, memoria, swap, disco, carga, red (gráficas de 6 min), discos y procesos.
- **Terminal** SSH con pestañas (se mantienen abiertas al cambiar de vista).
- **Terminales** (barra lateral): todas las sesiones SSH de todos los servidores en un solo lugar, en pestañas o en una cuadrícula de paneles (hasta 4 × 3); las pestañas y paneles se reordenan arrastrando. ⌘T nueva, ⌘⇧[ ] cambiar de pestaña.
- **Logs** (barra lateral): varios logs en vivo de cualquier servidor (servicios, contenedores, journal o archivos con `tail -F`), en paneles o unificados por hora. Filtro global, «solo errores» y conjuntos guardados.
- **Llavero SSH**: claves guardadas una vez (cifradas en el Llavero de macOS) y usadas en varios servidores. Generar (Ed25519/RSA/ECDSA), importar archivo o texto, copiar la clave pública e instalarla en un servidor (como `ssh-copy-id`).
- **Temas de terminal**: RaxoShell, One Dark, Dracula, Tokyo Night, Nord, Gruvbox, Monokai, Solarized (oscuro/claro) y GitHub Light; tipo de letra y forma del cursor.
- **Comentarios** (barra lateral y menú Ayuda): reportar errores, sugerir mejoras y solicitar funciones. Se envían al portal (`docs/feedback-api.md`); sin portal quedan pendientes y se mandan solos después. La información técnica es opcional, anonimizada y se puede ver antes de enviar.
- **Widget en la barra de menús**: icono junto al reloj con el estado de todos los servidores (CPU, RAM, disco, alertas) y acceso rápido a su terminal, archivos o servicios. El número junto al icono indica alertas o servidores sin conexión. Se puede ocultar en Ajustes.
- **Apariencia clara u oscura** (Ajustes → General): «Automático» sigue a macOS. El tema de la terminal «Automático» acompaña a la app (RaxoShell oscuro / GitHub Light).
- **Idiomas**: español e inglés (Ajustes → General → Idioma; «Automático» sigue el idioma del Mac).
- **Terminal en Archivos**: panel inferior (⌃`) con una terminal en la carpeta que estás viendo; «Ir a la carpeta actual» hace `cd` a la carpeta del explorador.
- **Archivos**: explorador remoto con favoritos, editor con resaltado (⌘S guarda, ⌘F busca), subir (botón o arrastrando desde Finder), descargar archivos y carpetas, renombrar, borrar, permisos/dueño, sudo opcional y «abrir terminal aquí». No instala nada en el servidor: usa `find`, `stat`, `cat` y `tar` por la conexión SSH existente. Si guardas un archivo que cambió en el servidor desde que lo abriste, avisa antes de sobrescribir.
- **Postgres**: explorador de tablas y editor SQL (⌘↵ ejecuta; si seleccionas texto, ejecuta solo eso).
- **Redis**: buscador de claves (SCAN), visor/editor por tipo y consola de comandos.
- **Servicios**: servicios systemd (en ejecución / con fallos / todos), iniciar, detener, reiniciar y logs en vivo (journalctl).
- **Docker**: contenedores con CPU/RAM y puertos, iniciar, detener, reiniciar y logs en vivo.
- **Alertas**: notificaciones de macOS por CPU o RAM altas sostenidas, disco casi lleno o servidor sin conexión (umbrales en *Alertas*).
- **Historial**: métricas guardadas por minuto en SQLite (`metrics.db`, 30 días); gráficas de 1 h, 24 h y 7 días con tooltip.
- **⌘K**: paleta para saltar a cualquier servidor, pestaña o acción.

Si una acción necesita sudo y tu usuario no tiene `NOPASSWD`, RaxoShell pide la contraseña y la guarda
solo en memoria mientras la app está abierta. Para Docker sin sudo, añade tu usuario al grupo `docker`.

No se instala nada en los servidores: las métricas se leen por SSH (`/proc`, `df`, `ps`) cada 3 s,
y Postgres/Redis se consultan a través de túneles SSH, así que los puertos 5432/6379 **no** tienen que estar abiertos.

## Uso

```bash
npm install          # solo la primera vez
npm start            # abrir en modo desarrollo
npm run dist         # empaqueta, firma (ad-hoc) e instala en ~/Applications/RaxoShell.app
```

El empaquetado se hace en `~/Library/Caches/panel-build` porque el Escritorio sincronizado con iCloud
añade atributos que invalidan la firma. La primera vez ábrela con clic derecho → Abrir y permite
el acceso a **Red local** (necesario para conectar a IPs privadas o de VPN).

## Añadir un servidor

`+ Añadir servidor` → host, usuario y autenticación:

- **Automático**: usa tu agente SSH y las claves de `~/.ssh` (id_ed25519, id_ecdsa, id_rsa).
- **Clave privada**: eliges el archivo (y su passphrase si la tiene).
- **Contraseña**.

En Postgres/Redis, el host es *visto desde el servidor* (normalmente `127.0.0.1`).

## Perfiles

Cada perfil tiene su propia lista de servidores (por ejemplo «Trabajo» y «Personal»); solo se vigilan los del
perfil activo. Se cambia desde el selector junto a «RaxoShell» en la barra lateral, desde el widget de la barra
de menús (clic en el perfil, o clic derecho en el icono), con ⌘K o con ⌥⌘1…9. Al cambiar se cierran las
terminales y logs abiertos. En **Ajustes → Perfiles** se crean, renombran, colorean, ordenan y borran, y cada
servidor se puede mover o copiar a otro perfil (también desde Configurar → Perfil). El llavero SSH, los ajustes
y las alertas son comunes a todos. Los servidores que ya existían quedan en el perfil «Principal».

**Claves por perfil.** Cada clave del llavero puede estar disponible en todos los perfiles o solo en algunos
(al generarla o importarla, o después con ⋯ → «Disponible en…»). En los demás perfiles no aparece ni se puede
usar. No se puede quitar una clave de un perfil donde algún servidor la usa, ni mover o copiar un servidor a un
perfil donde su clave no está disponible.

**PIN.** Un perfil puede protegerse con un PIN de 4 a 12 números (Ajustes → Perfiles → candado). Se bloquea al
abrir RaxoShell y con ⇧⌘L, y opcionalmente al cambiar de perfil, al minimizar o cerrar la ventana y al bloquear o suspender el Mac (Ajustes → Perfiles). Mientras está bloqueado no se conecta a sus servidores
(tampoco desde el widget), no muestra sus nombres y no se puede editar ni borrar. Se desbloquea con el PIN o con
Touch ID. Tras 5 fallos hay una espera creciente (de 30 s a 15 min). Del PIN solo se guarda un hash (scrypt).

## Comandos, procesos, túneles y seguridad

- **Comandos** (barra lateral): guarda comandos con nombre y ejecútalos en uno o varios servidores a la vez, con la
  salida de cada uno lado a lado, código de salida y duración. Opción sudo, cancelar (detiene todo el grupo de
  procesos en el servidor) y aviso antes de comandos peligrosos. También desde ⌘K. En **Terminales**, «Escribir en
  todas» envía lo que tecleas a todas las terminales visibles del hub.
- **Procesos** (pestaña de cada servidor): lista completa tipo htop con búsqueda, orden, vista en árbol y señales
  (terminar, forzar, recargar, pausar/reanudar; con sudo si el proceso es de otro usuario).
- **Túneles** (barra lateral): abre en tu Mac (solo 127.0.0.1) un puerto de un servidor, como `ssh -L`. Detecta los
  puertos que escuchan en el servidor, propone un puerto libre, se enciende solo al conectar si quieres, y se apaga al
  cambiar o bloquear el perfil.
- **Seguridad** (pestaña de cada servidor): revisión de solo lectura (firewall, SSH, bases de datos abiertas a
  Internet, intentos fallidos, fail2ban, actualizaciones automáticas, usuarios, últimos accesos) con el comando para
  arreglar cada aviso. RaxoShell no cambia nada: los comandos los copias y decides tú.
- **Servidor de salto** (Configurar → Conexión): conectar a un servidor que solo es accesible desde otro (bastion o
  red privada), como `ProxyJump`. Funciona también para terminales, archivos, túneles, Postgres y Redis.
- **Importar de `~/.ssh/config`** (Añadir servidor, vista general vacía o ⌘K): lee Host, HostName, User, Port,
  IdentityFile, ProxyJump e Include con las mismas reglas que ssh. Guarda las claves en el llavero (pide la passphrase
  si la tienen) y configura el salto. No modifica el archivo.
- **Tareas programadas** (Servicios → Programadas): cron (tu crontab, el de root y otros usuarios con sudo,
  /etc/crontab y /etc/cron.d), timers de systemd y scripts periódicos, con el horario en lenguaje claro y la próxima
  ejecución en la hora del servidor. Edición del crontab con vista previa y validación; «Ejecutar ahora» y logs de
  cada timer.
- **Uso del disco** (Archivos → icono de gráfico o ⌘K): como ncdu, qué ocupa más en cada carpeta, entrando carpeta a
  carpeta, con sudo para ver todo, «Ver en Archivos» y borrar indicando el espacio liberado.
- **Docker** (pestaña Docker): contenedores (logs, terminal dentro con `docker exec`, inspeccionar, pausar, eliminar),
  **stacks de compose** (levantar, detener, reiniciar, actualizar con pull + up, bajar, logs del stack), imágenes y
  volúmenes (en uso o no, borrar con confirmación) y **Limpiar…** (cuánto ocupa Docker y qué se puede recuperar).
- **Usuarios** (Seguridad → Usuarios): cuentas del servidor con grupos, administradores, último acceso y claves SSH
  autorizadas. Crear usuario (con clave del llavero o pegada), contraseña, cambio obligado, shell, grupos, sudo,
  bloquear (sin acceso ni con clave), borrar. No deja borrar, bloquear ni quitar el sudo al usuario con el que estás
  conectado ni a root.
- **Causa probable al perder la conexión**: al caer un servidor, RaxoShell comprueba desde tu Mac (sin tocar el
  servidor) tu red, si el Mac acaba de despertar, el servidor de salto, el DNS, el puerto y si SSH responde, y mira
  cómo iba antes de caer (memoria, CPU, disco). Muestra la causa y qué hacer en la tarjeta, la cabecera y el widget;
  «Diagnóstico» enseña cada comprobación. Al volver avisa si el servidor se reinició.
- **Copia de la configuración** (Ajustes → Datos): exporta servidores, perfiles, llavero, comandos, túneles y ajustes a
  un archivo `.raxoshell` cifrado (AES-256-GCM, clave derivada con scrypt de tu contraseña) e impórtalo en otro Mac.
  Importar añade sin borrar nada; los perfiles con el mismo nombre se unen y las claves no se duplican.

## Servidores Windows

RaxoShell también se conecta a Windows 10/11 y Windows Server con **OpenSSH Server** (Configuración → Sistema →
Características opcionales → Servidor OpenSSH). Detecta el sistema al conectar y usa PowerShell, que ya trae Windows:
no se instala nada.

- **Funciona:** terminal (la consola por defecto de OpenSSH, normalmente PowerShell), métricas (CPU, memoria, archivo de
  paginación, discos, red, procesos con más CPU), alertas, archivos por **SFTP** (unidades, Escritorio, Documentos, subir,
  descargar, editar, renombrar, borrar), procesos (terminar / forzar cierre) y servicios de Windows (iniciar, detener,
  reiniciar), túneles y Postgres/Redis por túnel.
- **Solo en Linux:** Seguridad, Docker, tareas programadas, usuarios, uso de disco por carpetas, permisos Unix y copias
  de seguridad. En un servidor Windows esas pestañas no aparecen.
- La «carga media» no existe en Windows: el Resumen muestra los núcleos. Un servicio cuenta como «con fallos» si es de
  inicio automático (no retrasado), está parado y salió con un código de error.
- **Escritorio:** en un servidor Windows abre su propio Escritorio remoto (RDP) por el túnel SSH, con Windows App en el
  Mac o Conexión a Escritorio remoto en Windows; el puerto 3389 no tiene que estar abierto a internet. Si está
  desactivado, RaxoShell ofrece activarlo (Windows Pro, Enterprise o Server; Windows Home no lo admite).
- Por seguridad no se borran `C:\`, `C:\Windows` (ni nada dentro), `Program Files`, `ProgramData` ni las carpetas de usuario.

## Windows

`npm run dist:win` (o `scripts/build-win.sh`) genera desde el Mac dos instaladores NSIS por usuario (sin necesidad de
administrador): `dist/RaxoShell-Setup-<versión>-x64.exe` (PCs Intel/AMD) y `dist/RaxoShell-Setup-<versión>-arm64.exe`
(nativo para Windows en ARM: Snapdragon, Surface, Windows en un Mac con Parallels/UTM). Mismo identificador: instalar uno
sustituye al otro. Sin certificado de firma, Windows SmartScreen avisa de «editor
desconocido» la primera vez.

Diferencias con el Mac (todo lo demás es igual):

- **Ventana:** sin marco; Windows dibuja minimizar / maximizar / cerrar arriba a la derecha. Sin menú de app.
- **Atajos:** Ctrl en lugar de ⌘ (paleta Ctrl+Mayús+K, nueva terminal Ctrl+Mayús+T, pestañas Ctrl+Tab, buscar F3…).
- **Terminal:** como Windows Terminal: Ctrl+C copia si hay selección (si no, interrumpe), Ctrl+V pega, Ctrl+Mayús+C/V.
- **Bandeja del sistema** en lugar de la barra de menús: al cerrar la ventana RaxoShell sigue ahí (vigilando y haciendo
  las copias programadas); clic derecho → Salir para cerrarla. Abrirla otra vez muestra la misma ventana.
- **Textos:** «Mac» → «PC», ⌘ → Ctrl, Finder → Explorador… se adaptan al vuelo (`src/i18n/i18n.js`, `forWin`).
- **Escritorio remoto de Windows (RDP):** se abre con «Conexión a Escritorio remoto» (mstsc), que ya trae Windows.
- **Restaurar copias en el PC:** con el `tar.exe` de Windows 10/11. **Agente SSH:** el de OpenSSH de Windows si está activo.
- Sin Touch ID (el PIN funciona igual). Credenciales cifradas con DPAPI de Windows (safeStorage).
- Registro de errores del proceso principal: `%APPDATA%\RaxoShell\main.log` (con `RAXO_DEBUG=1`, también el arranque).

## Linux

`npm run dist:linux` genera `dist/RaxoShell-<versión>-{x86_64,arm64}.AppImage`: un solo archivo que funciona en casi
cualquier distribución (`chmod +x` y abrir). Funciona como la versión de Windows: ventana sin marco con sus propios botones,
atajos con Ctrl, bandeja del sistema y textos adaptados. Las credenciales se cifran con el llavero del sistema (libsecret).
El Escritorio remoto de Windows se abre con **Remmina** (`sudo apt install remmina remmina-plugin-rdp`). Las
actualizaciones sustituyen el AppImage (si se usa otra forma de instalación, se descargan a mano).

## Desconectar un servidor

En la cabecera de cada servidor (y en su tarjeta cuando falla) está **Desconectar**: cierra la conexión, sus túneles y
bases de datos y deja de intentar conectar —sin reintentos, diagnóstico ni alertas— hasta que pulses **Conectar**. Se
mantiene aunque reinicies la app. Guardar cambios en *Configurar* también lo vuelve a conectar.

## Actualizaciones

RaxoShell consulta en GitHub si hay una versión nueva al abrirse y cada 12 horas (*Ajustes → Actualizaciones*, desactivable).
Nunca se instala sola: aparece un aviso con «Novedades», «Actualizar ahora», «Más tarde» y «Omitir esta versión».
Antes de instalar se comprueban el tamaño y la huella SHA-256 publicada por GitHub (y en Mac, que la app es RaxoShell con
su firma intacta).

**Publicar una versión:** `npm run release <versión> [notas.md]` sube el número de versión (las notas se guardan en
`docs/releases/v<versión>.md`), crea la etiqueta y la sube. **GitHub Actions** (`.github/workflows/release.yml`) compila en
máquinas reales —Mac Apple Silicon e Intel, Windows x64 y ARM64, Linux x86_64 y ARM64—, comprueba en cada sistema que la
app arranca y abre su ventana sin errores (`scripts/ci/smoke.js`) y, si todo va bien, publica la versión. Se puede lanzar
a mano desde *Actions* para compilar y probar sin publicar. `npm run release:local` hace todo desde este Mac.

## Copias de seguridad

Barra lateral → **Copias de seguridad**. Todo por SSH con lo que ya tiene el servidor (`tar`, `gzip`, `findmnt`,
`pg_dumpall`, `mysqldump`/`mariadb-dump`, `redis-cli`): no se instala nada.

- **Qué:** imagen completa (todos los sistemas de archivos locales, sin montajes de red ni virtuales; las bases de datos
  se vuelcan en limpio y se guarda un inventario: paquetes, servicios, crontabs, discos, red), carpetas, solo bases de
  datos (también las de contenedores Docker) o volúmenes Docker.
- **Dónde:** carpeta o disco del Mac, S3 compatible (Backblaze B2, Cloudflare R2, Amazon S3, Wasabi…; cliente propio con
  firma v4 y subida por partes) u otro servidor por SSH.
- **Cifrado** en el Mac con contraseña (AES-256-GCM, scrypt), **incremental** (`tar --listed-incremental`, una completa
  cada N), **programación** diaria o semanal con retención, **historial**. Las programadas se hacen mientras RaxoShell
  está abierta; las que se perdieron con el Mac apagado, al abrirla.
- **Restaurar:** navegar el contenido de cualquier copia (cadena incremental incluida, con los borrados), descargar al
  Mac, restaurar en el servidor en una carpeta aparte o en su sitio, restaurar bases de datos (en el mismo servidor o en
  otro, también en contenedores) y **restaurar la imagen completa en otro servidor** (reinstala paquetes, devuelve los
  archivos sin tocar discos, red, nombre ni arranque, y restaura las bases de datos).
- Estructura en el destino: `<servidor>/<copia>/<fecha>-full|inc/{files.tar.gz[.rx], db-*.sql.gz[.rx], inventory.txt.gz[.rx], manifest.json}`.

## Atajos de teclado

Se cambian en **Ajustes → Atajos de teclado**: clic en el atajo y pulsar la nueva combinación (Esc cancela, ⌫ lo
desactiva). No deja usar combinaciones de macOS (⌘Q, ⌘W, ⌘C…) ni ⌃ + letra, que necesita la terminal. Si la
combinación ya la usa otra acción, pregunta si quitársela. Se guardan por la posición de la tecla, así que funcionan
igual con teclado español o inglés.

## Terminales aparte y modo solo terminal

- **Ventana aparte**: ⇧⌘N (o el botón de la barra de terminales, o ⌘K) abre una ventana solo con terminales, para
  tenerla en otra pantalla. Lo que no sean terminales se abre en la ventana principal. Al cerrarla se cierran sus
  sesiones.
- **Modo solo terminal** (Ajustes → General → Modo): RaxoShell funciona como una app de terminales SSH, sin vigilar
  métricas ni alertas en segundo plano y sin el widget. Un clic en un servidor abre una terminal.

## Escritorio remoto (VNC)

Botón **Escritorio** en la cabecera de cada servidor (o ⌘K): abre una ventana con el escritorio del servidor usando
noVNC (MPL-2.0, empaquetado en `src/renderer/vendor/novnc.js` con `npm run vendor`). La conexión va por un canal dentro
de la conexión SSH: el servidor VNC puede escuchar solo en localhost y no se abre ningún puerto. Detecta los puertos
VNC del servidor, pide la contraseña (y la guarda cifrada si quieres), ajusta a la ventana o tamaño real, solo ver,
Ctrl+Alt+Supr, portapapeles y pantalla completa. RaxoShell no instala el servidor VNC: si no hay ninguno, explica
cómo instalarlo.

**Windows (RDP):** en Escritorio remoto, tipo «Windows (RDP)». RaxoShell comprueba que el PC responde, crea (si va
«a través de» un servidor) un túnel SSH a su puerto 3389, escribe un archivo `.rdp` (solo legible por ti) y lo abre con
**Windows App**, el cliente oficial y gratuito de Microsoft (si no está, ofrece instalarlo). La contraseña de Windows la
pide y guarda Windows App. Mientras se usa a través de un servidor, RaxoShell tiene que seguir abierta (es el túnel).

**Teclado y portapapeles:** ⌘V (y Ctrl+V) pega lo copiado en el Mac: el texto pasa al portapapeles del servidor y se
envía Ctrl+V. Con «⌘ = Ctrl» (activado por defecto) ⌘C, ⌘X, ⌘A, ⌘Z… funcionan en el escritorio remoto como en el Mac.
⇧⌘V escribe el texto tecla a tecla (terminales, pantallas de login, consolas sin portapapeles). Lo que se copia en el
servidor pasa al portapapeles del Mac.

**Sin registrar un servidor** (barra lateral → **Escritorio remoto**): conexión rápida a cualquier host:puerto,
**directa** desde el Mac (red local o VPN; VNC sin SSH no va cifrado y la app lo avisa) o **a través de** uno de tus
servidores por SSH (para el propio servidor o equipos de su red privada). Los escritorios se pueden guardar en el
perfil activo, con la contraseña cifrada, y abrir con un clic o desde ⌘K.

## Seguridad

- Las contraseñas se guardan cifradas con `safeStorage` (clave en el Llavero de macOS) en
  `~/Library/Application Support/RaxoShell/servers.json`.
- La huella SSH de cada servidor se guarda en la primera conexión; si cambia, la app se niega a conectar
  (usa *Configurar → Olvidar huella SSH* si reinstalaste el servidor).
- Recomendado: crear en Postgres un usuario propio para el panel en lugar de usar `postgres`.

## Estructura

```
src/main/      proceso principal (Node): ssh.js, stats.js, db.js, store.js, main.js, preload.js
src/renderer/  interfaz: index.html, styles.css, js/*.js (sin framework)
```

## Mac App Store

La versión de la App Store usa la compilación MAS de Electron y corre dentro del sandbox de Apple:

- **Claves SSH importadas**: al elegir la clave se guarda cifrada en el Llavero (el sandbox no deja leer `~/.ssh` ni usar el agente SSH). En esa versión no aparece la opción «Automático».
- Permisos (`build/entitlements.mas.plist`): conexiones salientes, archivos que elige el usuario y la carpeta Descargas.
- Compilar: `TEAM_ID=… BUNDLE_ID=… PROFILE=… scripts/build-mas.sh` (ver el propio script). Con `dev` al final genera una versión de prueba firmada para desarrollo.
- El `.pkg` resultante se sube con la app Transporter.

## Traducciones

Los textos usan `_t('Texto en español', ...args)` (`src/i18n/i18n.js`); `tn(n, singular, plural)` para plurales y `tx()` cuando hay nodos dentro de la frase.
El inglés está en `src/i18n/en.js` (clave = texto en español). Un texto sin traducir se muestra en español.
