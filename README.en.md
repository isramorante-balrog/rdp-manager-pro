# RDP Manager Pro

All your remote connections in one window. Free, open source, no session limits. [Español](README.md)

![Four sessions at once: SSH, RDP, SFTP and VNC](docs/img/sesiones.png)

- **Protocols:** RDP, VNC, SSH, Telnet, SFTP, FTP, FTPS, local terminal and web consoles
- **Sessions:** unlimited tabs, split view of 1, 2 or 4, extra windows
- **Browser:** the same interface in your browser at a fixed local address, with a button to move either way
- **RDP:** NLA, resolution that follows the window, text and file clipboard both ways, one click to open in the native client
- **SSH:** password, key or agent, chained jump hosts, live CPU, RAM and disk, session logs, type into several terminals at once
- **Tunnels:** local, remote and SOCKS5, unlimited, with automatic start
- **Files:** two panes, whole folders, queue, built-in editor, permissions
- **Organization:** folders with inherited credentials, tags, favorites, history, `Ctrl+Shift+K` search, snippets with `{{variables}}`
- **Imports:** mRemoteNG, RDCMan, `.rdp`, PuTTY, MobaXterm, OpenSSH config and CSV
- **Vault:** AES-256-GCM with a master password or the system keychain, auto-lock, encrypted backups

No account, telemetry, ads or paid tier. The only thing the app looks up by itself is whether GitHub has a new version, and you can turn that off. The interface is available in English and Spanish.

## From the browser

![The same interface inside a browser](docs/img/navegador.png)

Press **Go to the browser** in the top bar and confirm. Open sessions connect again there. Bookmark `http://127.0.0.1:7345/` to go straight in next time. Tick *Start with the computer, in the background* if the address should always answer; otherwise the app has to be open.

While access is on, closing the window leaves the app in the system tray. It only answers to this computer and to browsers you approve. `Ctrl+W`, `Ctrl+T` and `Ctrl+N` belong to the browser; in Chrome and Edge, full screen sends them to the session.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Install

Get the file for your system from [Releases](https://github.com/isramorante-balrog/rdp-manager-pro/releases/latest). Builds are **not signed** with a commercial certificate, so Windows SmartScreen and macOS Gatekeeper will warn the first time. Compare the file with `SHA256SUMS.txt` before you allow it. On Ubuntu and Debian prefer the `.deb`.

## Known limits

- Embedded RDP has no sound, drive or printer sharing, or RD Gateway. Use *Open in the native client* for those.
- FTP and FTPS cannot go through an SSH jump host.
- RDP was tested with xrdp and FreeRDP (NLA), not yet against Windows Server.
- There are no per-user permissions or central audit for teams.

From 1.2.0 the app updates itself when you approve it: *Update* appears in the top bar. The `.zip` copy only tells you, and Ubuntu and Debian ask for the administrator password. On macOS the system may ask again for permission to use the keychain after an update.

## Develop

`npm ci`, then `npm start`. `npm run check` runs types, lint and unit tests; `npm run test:e2e` drives the real app; `npm run dist` builds installers.

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Security](SECURITY.md)
