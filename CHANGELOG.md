# Cambios / Changelog

## 1.2.1

**Español**
- Vuelven los instaladores para macOS, que faltaron en 1.1.0 y 1.2.0. En Windows y Linux no cambia nada más.
- En macOS, después de actualizar, el sistema puede pedir tu contraseña para que la versión nueva use el llavero. Elige *Permitir siempre*.

**English**
- The macOS installers are back; 1.1.0 and 1.2.0 did not have them. Nothing else changes on Windows and Linux.
- On macOS, after an update the system may ask for your password so the new version can use the keychain. Choose *Always Allow*.

## 1.2.0

**Español**
- **Actualizaciones automáticas.** La aplicación busca versiones nuevas al abrir y dos veces al día. Cuando hay una, aparece el botón *Actualizar* con las novedades; con un clic la descarga, comprueba su huella, la instala y vuelve a abrir.
- Nada se instala sin tu permiso, y puedes desactivar la búsqueda en *Ajustes*, *Apariencia*. Ahí también está *Buscar ahora*.
- Si usas una versión anterior, instala esta a mano una sola vez. Las siguientes llegarán solas.

**English**
- **Automatic updates.** The app looks for new versions when it opens and twice a day. When there is one, an *Update* button appears with what is new; one click downloads it, checks its fingerprint, installs it and opens the app again.
- Nothing is installed without your say, and you can turn the check off in *Settings*, *Appearance*. *Check now* is there too.
- If you use an earlier version, install this one by hand once. The next ones will come by themselves.

## 1.1.0

**Español**
- **Úsalo desde el navegador.** El botón *Ir al navegador* abre la misma interfaz en tu navegador, con todas tus conexiones. Las sesiones abiertas se cierran en la ventana y se vuelven a conectar allá. *Ir a la aplicación* hace el camino de regreso.
- **Dirección fija** `http://127.0.0.1:7345/` para guardarla en favoritos y entrar directo. Responde mientras la aplicación esté abierta o en segundo plano.
- **Inicio con el equipo** (opcional): deja la aplicación en segundo plano para que la dirección siempre responda.
- Solo se puede entrar desde este mismo equipo y con navegadores que tú apruebes. Puedes quitarles el acceso cuando quieras.

**English**
- **Use it from the browser.** *Go to the browser* opens the same interface in your browser with all your connections. Open sessions close in the window and connect again there. *Go to the app* takes you back.
- **Fixed address** `http://127.0.0.1:7345/` to bookmark. It answers while the app is open or in the background.
- **Start with the computer** (optional), in the background, so the address always answers.
- Only this computer can get in, and only browsers you approve. You can remove their access at any time.

## 1.0.0

**Español**
- Primera versión: RDP, VNC, SSH, Telnet, SFTP, FTP, FTPS, terminal local y consolas web en una sola ventana, sin límite de conexiones, sesiones ni túneles.
- Pestañas, vista de hasta 4 sesiones y ventanas adicionales.
- Bóveda cifrada con contraseña maestra o llavero del sistema, y respaldo cifrado.
- Túneles SSH locales, remotos y SOCKS5, saltos encadenados, comandos guardados y escritura en varias terminales.
- Importa mRemoteNG, RDCMan, `.rdp`, PuTTY, MobaXterm, OpenSSH y CSV.
- Límites conocidos: el RDP integrado no tiene sonido, impresoras, unidades compartidas ni RD Gateway. Los instaladores no están firmados.

**English**
- First release: RDP, VNC, SSH, Telnet, SFTP, FTP, FTPS, local terminal and web consoles in one window, with no limit on connections, sessions or tunnels.
- Tabs, split view of up to 4 sessions, and extra windows.
- Vault encrypted with a master password or the system keystore, and encrypted backups.
- Local, remote and SOCKS5 SSH tunnels, chained jump hosts, snippets, and typing into several terminals.
- Imports mRemoteNG, RDCMan, `.rdp`, PuTTY, MobaXterm, OpenSSH and CSV.
- Known limits: embedded RDP has no sound, printers, shared drives or RD Gateway. Installers are not signed.
