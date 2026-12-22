# Seguridad / Security

## Reportar un problema / Report a problem
Usa **Security, Report a vulnerability** en GitHub. No abras un issue público con detalles que permitan explotarlo.
Please use GitHub private vulnerability reporting instead of a public issue.

## Diseño / Design
- The vault is one file encrypted with AES-256-GCM. Its random key is wrapped with scrypt (N=131072) from your master password, or with the system keychain if you choose that mode.
- **A lost master password cannot be recovered.** Keep an encrypted backup.
- Stored passwords stay in the main process. The interface only gets one when you press the eye button.
- RDP and VNC passwords are the exception while connecting: those engines run in the sandboxed interface and receive the password for that session.
- SSH host keys and TLS certificates are checked before credentials are sent. A changed key or certificate always stops and asks.
- Remote desktops go through a gateway that listens on loopback only and takes single-use tickets.
- FTP, Telnet and plain VNC are not encrypted by design. Use them inside an SSH tunnel or a trusted network.

Not covered: malware running as your own user while the vault is unlocked.
