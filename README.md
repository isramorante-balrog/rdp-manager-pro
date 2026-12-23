<p align="center"><img src="build/icon.png" width="96" alt=""></p>
<h1 align="center">RDP Manager Pro</h1>
<p align="center">Todas tus conexiones remotas en una sola ventana. Gratis, de código abierto y sin límites de sesiones.<br><a href="README.en.md">English</a> · <a href="https://github.com/isramorante-balrog/rdp-manager-pro/releases/latest">Descargar</a> · <a href="docs/RUNBOOK.md">Runbook</a> · <a href="SECURITY.md">Seguridad</a></p>

![Cuatro sesiones a la vez: SSH, RDP, SFTP y VNC](docs/img/sesiones.png)

## Qué hace

| | |
|---|---|
| **Protocolos** | RDP, VNC, SSH, Telnet, SFTP, FTP, FTPS, terminal local y consolas web |
| **Sesiones** | Pestañas sin límite, vista de 1, 2 o 4 sesiones y ventanas adicionales |
| **Navegador** | La misma interfaz en tu navegador, en una dirección local fija, con un botón para pasar de un lado al otro |
| **RDP** | NLA, resolución que se ajusta a la ventana, portapapeles de texto y archivos en ambos sentidos, capturas, botón para abrir la conexión en el cliente nativo |
| **SSH** | Contraseña, llave o agente, saltos encadenados, CPU, RAM y disco del servidor en vivo, registro de sesión, escribir en varias terminales a la vez |
| **Túneles** | Locales, remotos y SOCKS5, sin límite y con inicio automático |
| **Archivos** | Dos paneles, arrastrar y soltar, carpetas completas, cola con cancelación, editor de texto y permisos |
| **Organización** | Carpetas que heredan acceso, etiquetas, favoritos, historial, búsqueda con `Ctrl+Shift+K`, comandos guardados con `{{variables}}` |
| **Red** | Comprobar qué servidores responden, Wake-on-LAN |
| **Migración** | Importa mRemoteNG, RDCMan, `.rdp`, PuTTY, MobaXterm, OpenSSH y CSV |
| **Bóveda** | AES-256-GCM con contraseña maestra o el llavero del sistema, bloqueo automático, respaldo cifrado, archivo que puedes poner en tu propia carpeta sincronizada |

No hay cuenta, telemetría, publicidad ni versión de pago. Lo único que la aplicación consulta por su cuenta es si hay una versión nueva en GitHub, y se puede desactivar.

![Archivos por SFTP](docs/img/archivos.png)

## Desde el navegador

![La misma interfaz dentro del navegador](docs/img/navegador.png)

1. Pulsa **Ir al navegador** en la barra superior y confirma. Tus sesiones abiertas se vuelven a conectar en el navegador.
2. Guarda `http://127.0.0.1:7345/` en favoritos para entrar directo la próxima vez.
3. Marca *Iniciar con el equipo, en segundo plano* si quieres que la dirección responda siempre. Sin eso, la aplicación tiene que estar abierta.

Al cerrar la ventana, la aplicación sigue en la bandeja del sistema mientras el acceso esté activo. Solo responde a este equipo y a los navegadores que apruebes. En el navegador, `Ctrl+W`, `Ctrl+T` y `Ctrl+N` los toma el propio navegador; en Chrome y Edge, la pantalla completa los envía a la sesión.

Consulta los cambios de cada versión en [CHANGELOG.md](CHANGELOG.md).

## Instalación

Descarga el archivo de tu sistema en [Releases](https://github.com/isramorante-balrog/rdp-manager-pro/releases/latest).

| Sistema | Archivo |
|---|---|
| Windows | `...-win-x64.exe` o `...-win-arm64.exe`. El `.zip` funciona sin instalar |
| macOS | `...-mac-arm64.dmg` (Apple Silicon) o `...-mac-x64.dmg` (Intel) |
| Ubuntu y Debian | `.deb` (recomendado) |
| Otras distribuciones | `.AppImage` |

Desde la versión 1.2.0 la aplicación se actualiza sola cuando tú lo apruebas: aparece *Actualizar* en la barra superior. La copia `.zip` solo avisa, y en Ubuntu y Debian se pide la contraseña de administrador. En macOS, el sistema puede pedirte otra vez permiso para usar el llavero después de actualizar.

Los instaladores **no están firmados** con un certificado comercial, así que el sistema avisará la primera vez. En Windows: *Más información* y luego *Ejecutar de todas formas*. En macOS: *Ajustes del Sistema*, *Privacidad y seguridad*, *Abrir de todos modos*. Antes de hacerlo, compara el archivo con `SHA256SUMS.txt`; el [runbook](docs/RUNBOOK.md) explica cómo.

## Frente a la competencia

Datos de las ediciones gratuitas, consultados en diciembre de 2026.

| Producto | Límite principal de la edición gratuita |
|---|---|
| MobaXterm Home | 12 sesiones, 2 túneles SSH, 4 macros; solo Windows [[1]](https://thebackroomtech.com/best-remote-connection-managers-sysadmins-ssh-rdp-vnc/) |
| Royal TS | 10 conexiones y 10 credenciales; sin cliente para Linux [[1]](https://thebackroomtech.com/best-remote-connection-managers-sysadmins-ssh-rdp-vnc/) |
| Remote Desktop Manager Free | Sin integración con gestores de contraseñas ni estado de conexión en tiempo real, entre otras funciones [[2]](https://docs.devolutions.net/rdm/overview-of-devolutions-rdm/compare-editions) |
| Termius Starter | Sincronización y registros de sesión son de pago [[3]](https://termius.com/pricing) |
| mRemoteNG | Gratis y abierto; solo Windows [[1]](https://thebackroomtech.com/best-remote-connection-managers-sysadmins-ssh-rdp-vnc/) |
| **RDP Manager Pro** | Sin límite de conexiones, credenciales, sesiones ni túneles; Windows, macOS y Linux |

[electerm](https://github.com/electerm/electerm) es otra opción abierta muy completa. Aquí el énfasis está en la bóveda cifrada, la verificación de certificados RDP antes de enviar la contraseña y la herencia de accesos.

## Lo que todavía no hace

- El RDP integrado no tiene sonido, no comparte unidades ni impresoras y no usa RD Gateway. Para eso, el botón *Abrir con el cliente nativo* usa mstsc, FreeRDP o Windows App.
- FTP y FTPS no pasan por un salto SSH.
- El RDP se ha probado con xrdp y con FreeRDP (NLA). Falta una prueba documentada contra Windows Server; si algo falla, [abre un reporte](https://github.com/isramorante-balrog/rdp-manager-pro/issues).
- No hay permisos por usuario ni auditoría centralizada para equipos.

## Desarrollo

```powershell
npm ci            # dependencias
npm start         # compilar y abrir
npm run check     # tipos, estilo y pruebas unitarias
npm run test:e2e  # la aplicación real contra un servidor SSH de prueba
npm run test:browser  # la interfaz dentro de Chrome
npm run dist      # instaladores en release/
```

Electron, TypeScript y React, con [IronRDP](https://github.com/Devolutions/IronRDP), [noVNC](https://github.com/novnc/noVNC), [xterm.js](https://xtermjs.org), [ssh2](https://github.com/mscdex/ssh2) y [basic-ftp](https://github.com/patrickjuchli/basic-ftp). Consulta [CONTRIBUTING.md](CONTRIBUTING.md).

Licencia [MIT](LICENSE). Componentes de terceros en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Proyecto independiente, sin relación con Microsoft ni con los productos mencionados.
