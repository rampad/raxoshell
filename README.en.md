<div align="center">

<img src="src/renderer/icon.png" width="96" alt="RaxoShell">

# RaxoShell

**Your Linux and Windows servers in one desktop app: monitoring, terminals, files, Docker, databases and backups.**

Agentless: everything goes over SSH using the tools the server already has. **Nothing gets installed on your servers.**

[![Latest release](https://img.shields.io/github/v/release/rampad/raxoshell?label=version)](https://github.com/rampad/raxoshell/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-desktop-555)

**[⬇️ Download](https://github.com/rampad/raxoshell/releases/latest)** · [raxorin.com/raxoshell](https://raxorin.com/en/raxoshell/) · **English** · [Español](README.md)

<img src="docs/screenshots/overview.jpg" alt="RaxoShell overview" width="900">

</div>

---

## Why RaxoShell

- **Truly agentless.** Metrics come from `/proc`, `df` and `ps`; files from `find`, `stat` and `tar`; backups from `tar`, `gzip` and `pg_dump`. Nothing to install, nothing to maintain on the server.
- **Everything in one place.** What you'd usually split between Termius, a web panel, a SQL client, Portainer and backup scripts.
- **Your data stays on your computer.** Passwords and keys are encrypted with the system's secure storage (macOS Keychain, Windows DPAPI or the Linux keyring). No accounts, no cloud.
- **Postgres and Redis over an SSH tunnel.** Ports 5432 / 6379 don't need to be open.
- **Linux and Windows.** It connects to Linux servers and to Windows with OpenSSH; the app runs on macOS, Windows and Linux.

## Features

| | |
|---|---|
| 📊 **Monitoring** | CPU, RAM, swap, disk, load and network for every server; 30-day history; alerts with system notifications; the likely cause when a connection drops. |
| 🖥️ **Terminals** | SSH with tabs and panes (up to 4 × 3), a separate window or a terminal-only mode, predictive echo for slow links, typing into all of them at once, 10 themes. |
| 📁 **Files** | Remote explorer with an editor (highlighting, find, save), drag-and-drop uploads, folder downloads, permissions, optional sudo, `ncdu`-style disk usage. |
| 🐳 **Docker** | Containers, Compose stacks, images, volumes, live logs, `exec`, inspection and cleanup. |
| ⚙️ **System** | systemd services, processes (tree, signals), scheduled tasks (cron and timers), users and groups, sudo and SSH keys, security review. |
| 🗄️ **Databases** | Postgres (table explorer, SQL editor, row editing) and Redis (keys by type, console). |
| 💾 **Backups** | Full server image, folders, databases (also in containers) or Docker volumes → to your computer, S3 or another server. Encrypted on your computer (AES-256-GCM), incremental, scheduled, with retention and restore (files, databases or the whole image onto another server). |
| 🪟 **Windows servers** | Windows 10/11 and Windows Server with OpenSSH: terminal (PowerShell), metrics, files over SFTP, Windows processes and services, and their Remote Desktop (RDP) through the SSH tunnel. |
| 🔗 **Networking** | SSH tunnels with reconnection, jump hosts (ProxyJump), import from `~/.ssh/config`. |
| 🖼️ **Remote desktop** | Built-in VNC viewer (direct or through a server) and Windows desktops over RDP with automatic tunneling (Windows App on Mac, the Windows client, or Remmina on Linux). |
| 🔌 **Connections** | Automatic reconnection, outage diagnosis and a *Disconnect* button to pause a server with no retries. |
| ⚡ **Commands** | Saved snippets and running them on several servers at once. |
| 👤 **Profiles** | Separate groups of servers (work, clients…), optional PIN, Touch ID on Mac, automatic locking. |
| 🔑 **SSH keychain** | Generate, import and install keys (like `ssh-copy-id`), shared or per profile. |

<table>
<tr>
<td><img src="docs/screenshots/server.jpg" alt="Server summary"></td>
<td><img src="docs/screenshots/terminal.jpg" alt="SSH terminal"></td>
</tr>
<tr>
<td align="center"><sub>Server summary</sub></td>
<td align="center"><sub>SSH terminal</sub></td>
</tr>
</table>

> The interface is available in English and Spanish (*Settings → General → Language*; “Automatic” follows your system). The screenshots show the Spanish UI.

## Installation

Download the **[latest release](https://github.com/rampad/raxoshell/releases/latest)** (also at [raxorin.com/raxoshell](https://raxorin.com/en/raxoshell/), which recommends the right one for your computer) or build it yourself (see [Development](#development)).

| System | File |
|---|---|
| macOS (Apple Silicon) | `RaxoShell-<version>-mac-arm64.zip` |
| macOS (Intel) | `RaxoShell-<version>-mac-x64.zip` |
| Windows x64 (Intel / AMD) | `RaxoShell-Setup-<version>-x64.exe` |
| Windows ARM64 (Snapdragon, Surface, Windows on Mac) | `RaxoShell-Setup-<version>-arm64.exe` |
| Linux x86_64 | `RaxoShell-<version>-x86_64.AppImage` |
| Linux ARM64 | `RaxoShell-<version>-arm64.AppImage` |

> Releases aren't signed with a paid certificate yet, so the first time:
> - **macOS:** unzip and move RaxoShell to *Applications*. If it says it can't be verified: *System Settings → Privacy & Security → Open Anyway*.
> - **Windows:** SmartScreen warns about an “unknown publisher”: *More info → Run anyway*. It installs without admin rights.
> - **Linux:** `chmod +x RaxoShell-*.AppImage` and open it.
>
> After that, RaxoShell tells you about new versions and updates when you decide.

**Server requirements:** Linux with SSH (designed for Ubuntu / Debian; tested on Ubuntu 24.04) or Windows with OpenSSH Server (tested on Windows 11). If an action needs privileges and your user doesn't have passwordless `sudo`, RaxoShell asks for the password and keeps it in memory only.

## Development

Requires Node.js 20+.

```bash
npm install        # dependencies (and brands the development Electron as “RaxoShell Dev”)
npm start          # run in development mode
npm run dist       # macOS: package, ad-hoc sign and install to ~/Applications/RaxoShell.app
npm run dist:win   # Windows: builds dist/RaxoShell-Setup-<version>-{x64,arm64}.exe (from the Mac)
npm run dist:linux # Linux: builds dist/RaxoShell-<version>-{x86_64,arm64}.AppImage (from the Mac)
npm run vendor     # rebuilds the VNC viewer (noVNC) into src/renderer/vendor/novnc.js
npm run release 0.3.0 notes.md   # publishes a release: GitHub Actions builds on real Mac, Windows and Linux, checks it starts and publishes it
npm run release:local 0.3.0      # the same, but building everything on this Mac
```

### Structure

```
src/
  main/            main process (Node)
    ssh.js         SSH connections, jump hosts (ProxyJump), host keys
    remote.js      what runs on Linux servers (metrics, Docker, users, cron…)
    winhost.js     Windows servers: detection, metrics, processes and services with PowerShell
    winfiles.js    files on Windows servers over SFTP
    updater.js     new-version notice and install on the user's request
    store.js       configuration and encrypted secrets (safeStorage)
    backups/       backup engine: incremental tar, encryption, S3 (SigV4), restore
    main.js        windows, IPC, scheduler, menu bar / system tray
  renderer/        framework-free UI (HTML + CSS + JS), xterm.js and noVNC
  i18n/            translations (key = Spanish text; English in en.js)
scripts/           builds for macOS, Mac App Store, Windows and Linux; publishing (release.sh)
docs/              full manual (Spanish), feedback API, screenshots
```

### Translations

Texts are written in Spanish with `_t('Texto', ...args)`; the English translation lives in `src/i18n/en.js`. On Windows and Linux, texts written for the Mac (“Mac”, ⌘, Finder…) adapt automatically.

## Updates

RaxoShell tells you when a new version is available (it checks GitHub on startup and every 12 hours; this can be turned off
in Settings). **It never installs by itself:** you choose “Update now”, “Later” or “Skip this version”. On Windows the
installer runs silently; on macOS the app is replaced; on Linux, the AppImage. Before installing, it verifies the size,
the SHA-256 digest published by GitHub and, on Mac, the app's identifier and signature.

## Security and privacy

- Credentials are encrypted with `safeStorage` (macOS Keychain, Windows DPAPI, Linux keyring via libsecret); never in plain text.
- Each server's SSH host key is pinned on first connection: if it changes, RaxoShell refuses to connect.
- Encrypted backups are encrypted **on your computer** before upload: neither S3 nor the destination server can read them.
- RaxoShell doesn't send your data anywhere; it only checks GitHub for new versions (can be turned off). Feedback / bug reports are optional and show what's sent before sending it.

## Support the project

RaxoShell is an independent project. If it saves you time, you can support it on **[GitHub Sponsors](https://github.com/sponsors/rampad)** ❤️ — sponsors are shown in the app's *About* window.

## Credits and licenses

Made by **[Benjamin (@rampad)](https://github.com/rampad)**. Free software under the **[MIT license](LICENSE)**: use it, modify it and share it, including for commercial purposes.

RaxoShell builds on [Electron](https://www.electronjs.org/), [xterm.js](https://xtermjs.org/), [ssh2](https://github.com/mscdex/ssh2), [noVNC](https://novnc.com/), [node-postgres](https://node-postgres.com/), [ioredis](https://github.com/redis/ioredis) and [Lucide](https://lucide.dev/)-style icons. The full list of open-source components, with their licenses, is in the app (*Settings → About → Licenses*) and is generated with `npm run licenses`. Credits, contributors and sponsors are edited in [`src/about.json`](src/about.json).

## Documentation

The [full manual](docs/MANUAL.md) (in Spanish) covers every feature, keyboard shortcuts, Windows servers, the differences in the Windows and Linux versions, and the Mac App Store build.
