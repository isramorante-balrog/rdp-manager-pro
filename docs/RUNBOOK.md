# Runbook de RDP Manager Pro

Todos los comandos son para **PowerShell 7 (`pwsh`)** y funcionan en Windows, macOS y Linux salvo que se indique. Ejecuta las fases en orden. Cada paso que publica o borra algo va solo y después de una verificación.

| Fase | Para qué | ¿Cambia algo fuera de tu equipo? |
|---|---|---|
| [1](#fase-1-descargar-verificar-e-instalar) | Descargar, verificar e instalar | No |
| [2](#fase-2-primer-uso) | Crear la bóveda y la primera conexión | No |
| [3](#fase-3-respaldar-y-restaurar) | Respaldar y restaurar | No |
| [4](#fase-4-preparar-el-código) | Preparar el código | No |
| [5](#fase-5-comprobar-sin-publicar) | Comprobar y empaquetar sin publicar | No |
| [6](#fase-6-publicar-una-versión) | Publicar una versión | **Sí** |
| [7](#fase-7-retirar-una-versión) | Retirar una versión | **Sí, borra** |

Para usar la aplicación bastan las fases 1 a 3. El uso desde el navegador está en [2B](#fase-2b-usarla-desde-el-navegador).

## Fase 1. Descargar, verificar e instalar

Necesitas [GitHub CLI](https://cli.github.com) con sesión iniciada. También puedes bajar los archivos desde la página de Releases y seguir en 1.3.

**1.1 Sesión en GitHub**

```powershell
gh auth status
```

Resultado esperado: `✓ Logged in to github.com account <tu usuario>`. Si no aparece, ejecuta `gh auth login`.

**1.2 Descargar**

```powershell
$Repo   = 'isramorante-balrog/rdp-manager-pro'
$Tag    = 'v1.2.0'
$Folder = Join-Path $HOME 'Downloads' "rdp-manager-pro-$Tag"
New-Item -ItemType Directory -Path $Folder -Force | Out-Null
gh release download $Tag --repo $Repo --pattern '*win-x64.exe' --pattern 'SHA256SUMS.txt' --dir $Folder
Get-ChildItem $Folder
```

| Parámetro | Significado |
|---|---|
| `$Tag` | Versión que quieres instalar |
| `--repo` | Repositorio de origen |
| `--pattern` | Archivos a bajar. En macOS usa `'*mac-arm64.dmg'` o `'*mac-x64.dmg'`; en Linux `'*.deb'` o `'*.AppImage'` |
| `--dir` | Carpeta de destino |

Resultado esperado: el instalador y `SHA256SUMS.txt`.

**1.3 Verificar**

```powershell
$File     = Get-ChildItem $Folder -File | Where-Object Name -ne 'SHA256SUMS.txt' | Select-Object -First 1
$Expected = (Select-String -Path "$Folder/SHA256SUMS.txt" -SimpleMatch $File.Name).Line.Split(' ')[0]
$Actual   = (Get-FileHash $File.FullName -Algorithm SHA256).Hash
$Actual -eq $Expected
```

Resultado esperado: `True`.

> **STOP & VERIFY:** confirma que la salida es `True` antes de ejecutar el instalador. Si es `False`, borra el archivo y descárgalo otra vez.

**1.4 Instalar**

| Sistema | Comando | Aviso esperado |
|---|---|---|
| Windows | `Start-Process $File.FullName` | SmartScreen: *Más información*, *Ejecutar de todas formas* |
| macOS | `open $File.FullName` y arrastra la app a Aplicaciones | Gatekeeper: *Ajustes del Sistema*, *Privacidad y seguridad*, *Abrir de todos modos* |
| Ubuntu y Debian | `sudo apt install $File.FullName` | Ninguno |
| Otro Linux | `chmod +x $File.FullName`, y luego `& $File.FullName` | Requiere FUSE 2 (`libfuse2`) |

Los avisos aparecen porque los instaladores no están firmados. Éxito: la aplicación abre en la pantalla para crear la bóveda.

## Fase 2. Primer uso

1. Elige cómo proteger la bóveda. *Contraseña maestra* sirve para llevarla a otro equipo; *llavero del sistema* abre sin preguntar en este equipo.

> **STOP & VERIFY:** confirma que guardaste la contraseña maestra en un lugar seguro antes de cargar conexiones. No existe forma de recuperarla.

2. Comprueba que tu equipo alcanza el servidor.

```powershell
Test-NetConnection -ComputerName 192.168.1.10 -Port 3389   # solo Windows
```

| Parámetro | Significado |
|---|---|
| `-ComputerName` | Nombre o IP del servidor |
| `-Port` | RDP 3389, SSH y SFTP 22, VNC 5900, FTP 21, FTPS implícito 990, Telnet 23 |

Resultado esperado: `TcpTestSucceeded : True`. En otros sistemas usa el botón *Comprobar qué servidores responden*.

3. Pulsa **+**, elige el protocolo, llena los datos y pulsa *Guardar y conectar*.
4. La primera vez verás la huella del servidor.

> **STOP & VERIFY:** confirma que la huella coincide con la del servidor antes de pulsar *Confiar y conectar*. En un servidor SSH se obtiene con `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`.

Éxito: el punto de la pestaña queda verde.

| Mensaje | Qué revisar |
|---|---|
| El servidor rechazó la conexión (`ECONNREFUSED`) | El puerto o que el servicio esté encendido |
| `ETIMEDOUT` | Firewall, VPN o dirección |
| Usuario o contraseña incorrectos | Credencial y dominio |
| La llave o el certificado cambió | No continúes hasta saber por qué cambió |

## Fase 2B. Usarla desde el navegador

**2B.1 Activar.** Pulsa *Ir al navegador* en la barra superior y confirma en la ventana. Éxito: el navegador abre con tus conexiones y las sesiones que tenías se vuelven a conectar.

**2B.2 Comprobar la dirección**

```powershell
$Url = 'http://127.0.0.1:7345/'
(Invoke-WebRequest -Uri $Url).StatusCode
```

| Parámetro | Significado |
|---|---|
| `-Uri` | Tu dirección. Si otro programa ocupa el puerto 7345 se usa el siguiente libre; la correcta aparece en la ventana del botón |

Resultado esperado: `200`. Si no conecta, la aplicación no está abierta o el acceso está desactivado.

**2B.3 Entrar directo.** Guarda la dirección en favoritos. Marca *Iniciar con el equipo, en segundo plano* para que responda siempre.

```powershell
Start-Process $Url
```

**2B.4 Otro navegador.** Abre la dirección y pulsa *Pedir acceso*. La aplicación preguntará si lo dejas entrar.

> **STOP & VERIFY:** confirma que tú lo pediste y que el número de la aplicación es el mismo que muestra el navegador antes de pulsar *Permitir*. Ese navegador podrá usar todas tus conexiones.

**2B.5 Desactivar.** En la misma ventana, *Desactivar acceso* cierra la dirección y sus sesiones, y el icono de basura quita un solo navegador. Compruébalo:

```powershell
Test-NetConnection -ComputerName 127.0.0.1 -Port 7345   # solo Windows
```

Resultado esperado: `TcpTestSucceeded : False`.

## Fase 2C. Actualizar

La búsqueda es automática. Para hacerla en el momento: *Ajustes*, *Apariencia*, *Buscar ahora*.

**2C.1 Ver qué versión hay publicada**

```powershell
$Repo = 'isramorante-balrog/rdp-manager-pro'
(Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest").tag_name
```

`-Uri` es la misma dirección que consulta la aplicación. Resultado esperado: `v1.2.0` o posterior.

**2C.2 Instalar.** Pulsa *Actualizar* en la barra superior y lee las novedades.

> **STOP & VERIFY:** confirma que no tienes trabajo a medias en sesiones abiertas y que tu respaldo (fase 3) está al día antes de pulsar *Actualizar y reiniciar*. Las sesiones se cierran.

Éxito: la aplicación se cierra, vuelve a abrir y *Ajustes* muestra la versión nueva. Si dice que la huella no coincide, no se instaló nada; vuelve a intentarlo más tarde.

## Fase 3. Respaldar y restaurar

**3.1 Respaldar.** Abre *Importar y exportar*, escribe una contraseña para el respaldo y pulsa *Guardar respaldo*. Comprueba el archivo:

```powershell
$Backup = Read-Host 'Ruta del respaldo'
Get-Item $Backup | Select-Object Name, Length, LastWriteTime
Select-String -Path $Backup -SimpleMatch '192.168.1.10' -Quiet
```

Resultado esperado: el archivo pesa más de 0 y la última línea no devuelve `True`, porque el contenido va cifrado. Cambia la IP por la de uno de tus servidores.

**3.2 Restaurar.** En *Importar y exportar* pulsa *Elegir archivo* y selecciona el respaldo. Éxito: aparece el número de conexiones importadas.

> **STOP & VERIFY:** confirma que restauraste el respaldo en otro equipo o perfil y que abre con su contraseña antes de desinstalar o borrar la bóveda original.

## Fase 4. Preparar el código

```powershell
git clone https://github.com/isramorante-balrog/rdp-manager-pro.git
Set-Location rdp-manager-pro
node --version
npm ci
```

Resultado esperado: `v24` o superior, y `added ... packages` sin `npm error`. `npm ci` instala exactamente lo que indica `package-lock.json`. En Linux hacen falta `python3`, `make` y `g++`.

```powershell
npm start
```

Compila y abre la aplicación. Para no tocar tu bóveda real, define antes una carpeta de datos aparte:

```powershell
$env:RMP_DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) 'rmp-dev'
```

## Fase 5. Comprobar sin publicar

**5.1 Tipos, estilo y pruebas unitarias**

```powershell
npm run check
$LASTEXITCODE
```

Resultado esperado: `Test Files 5 passed`, `Tests 29 passed` y `0`.

**5.2 Aplicación real contra un servidor de prueba**

```powershell
npm run build
npm run test:e2e     # en Linux sin pantalla: xvfb-run -a npm run test:e2e
$LASTEXITCODE
npm run test:browser # necesita Google Chrome instalado
$LASTEXITCODE
```

Resultado esperado: nueve líneas `ok` en cada prueba, ninguna con `FAIL`, y `0`.

```text
ok   ask for the host key, sign in and type (393 ms)
ok   download over SFTP (136 ms)
ok   reopen: locked, nothing readable, data intact (1712 ms)
```

> **STOP & VERIFY:** confirma que todos los `$LASTEXITCODE` son `0` antes de empaquetar.

**5.3 Empaquetar en tu equipo**

```powershell
npm run dist
$Exe = Get-Item 'release/win-unpacked/RDP Manager Pro.exe'
npm run test:packaged -- $Exe.FullName
```

`npm run dist` usa `--publish never`, así que nunca sube nada. El argumento de `test:packaged` es el ejecutable: en Linux `release/linux-unpacked/rdp-manager-pro`; en macOS con Apple Silicon `release/mac-arm64/RDP Manager Pro.app/Contents/MacOS/RDP Manager Pro`.

Resultado esperado: tres líneas `ok` y `version 1.2.0`.

**5.3B Probar la actualización automática**

El ensayo 5.4 lo hace en los tres sistemas. En Linux también puedes hacerlo en tu equipo, creando antes una versión 0.0.1:

```powershell
npx electron-builder --linux AppImage --x64 --publish never '-c.extraMetadata.version=0.0.1' '-c.directories.output=release-old'
npm run test:update -- (Get-Item release-old/*.AppImage).FullName (Get-Item release/*.AppImage).FullName
```

El primer argumento es la versión anterior y el segundo la nueva. Resultado esperado: tres líneas `ok`.

**5.4 Ensayo en los tres sistemas**

```powershell
$Repo = 'isramorante-balrog/rdp-manager-pro'
gh workflow run release.yml --repo $Repo --ref main
Start-Sleep -Seconds 10
$RunId = gh run list --repo $Repo --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId'
gh run watch $RunId --repo $Repo --exit-status
```

| Parámetro | Significado |
|---|---|
| `--ref` | Rama que se construye. Desde una rama se construye y prueba, pero no se publica |
| `--workflow`, `--limit` | Localizan la ejecución que acabas de lanzar |
| `--exit-status` | Devuelve error si la ejecución falla |

Resultado esperado: `windows`, `linux` y `macos` en verde, y los dos `publish` omitidos.

## Fase 6. Publicar una versión

**6.1 Notas y número de versión**

Agrega a `CHANGELOG.md` una sección `## 1.2.1`; de ahí salen las notas de la versión. Sin ella, la publicación se detiene. Compruébalo con `node scripts/release-notes.mjs 1.2.1`, que debe mostrar ese texto.

```powershell
$Version = '1.2.1'
npm version $Version --no-git-tag-version
git add package.json package-lock.json CHANGELOG.md
git commit -m "Version $Version"
git push origin main
```

`--no-git-tag-version` cambia los archivos sin crear la etiqueta, para que publicar siga siendo un paso aparte.

> **STOP & VERIFY:** confirma que el flujo *CI* de ese commit está en verde (`gh run list --repo $Repo --limit 3`) y que `$Version` coincide con `package.json` antes de crear la etiqueta.

**6.2 Publicar**

```powershell
git tag "v$Version"
git push origin "v$Version"
```

También puedes hacerlo desde la web: *Releases*, *Draft a new release*, escribe la etiqueta y pulsa *Publish release*. En ambos casos GitHub tarda unos 10 minutos en construir, probar y adjuntar los instaladores; si falla una prueba de Windows o Linux no adjunta ninguno.

Windows y Linux se publican sin esperar a macOS. Si GitHub no tiene una máquina macOS libre, cancela esa parte. Puedes relanzarla con `gh run rerun $RunId --failed --repo $Repo`, o adjuntar los instaladores de un ensayo (5.4) que haya pasado en ese mismo commit:

```powershell
gh workflow run attach.yml --repo $Repo -f tag="v$Version" -f run=$RunId
```

`tag` es la versión ya publicada y `run` el número del ensayo. Si el commit no coincide, el flujo se detiene sin subir nada.

**6.3 Verificar**

```powershell
gh release view "v$Version" --repo $Repo --json tagName,isDraft,assets --jq '{tag:.tagName, draft:.isDraft, files:[.assets[].name]}'
```

Resultado esperado, con siete instaladores y la lista de huellas:

```json
{
  "tag": "v1.2.1",
  "draft": false,
  "files": [
    "RDP-Manager-Pro-1.2.1-linux-amd64.deb",
    "RDP-Manager-Pro-1.2.1-linux-x86_64.AppImage",
    "RDP-Manager-Pro-1.2.1-mac-arm64.dmg",
    "RDP-Manager-Pro-1.2.1-mac-x64.dmg",
    "RDP-Manager-Pro-1.2.1-win-arm64.exe",
    "RDP-Manager-Pro-1.2.1-win-x64.exe",
    "RDP-Manager-Pro-1.2.1-win-x64.zip",
    "SHA256SUMS.txt"
  ]
}
```

## Fase 7. Retirar una versión

Primero ocúltala, que se puede deshacer:

```powershell
gh release edit "v$Version" --repo $Repo --draft=true
```

`--draft=true` la quita de la vista pública sin borrar nada; `--draft=false` la devuelve.

> **STOP & VERIFY:** confirma con `gh release view "v$Version" --repo $Repo` que es la versión correcta y que tienes copia de sus archivos antes de borrarla. Este paso no se puede deshacer.

```powershell
gh release delete "v$Version" --repo $Repo --cleanup-tag
```

`--cleanup-tag` borra también la etiqueta. El comando pide confirmación; no agregues `--yes`.

## Mapa de módulos

| Módulo | Función | Cómo comprobarlo |
|---|---|---|
| `src/main/vault.ts` | Cifrado, bloqueo y fusión de bóvedas | `npx vitest run test/unit/vault.test.ts` |
| `src/main/importers.ts` | Importar y exportar | `npx vitest run test/unit/importers.test.ts` |
| `src/shared/types.ts`, `resolve.ts` | Conexión rápida, herencia de accesos | `npx vitest run test/unit/core.test.ts` |
| `src/main/ssh.ts`, `terminals.ts`, `telnet.ts` | Terminales | `npm run test:e2e`, pasos *sign in* y *local terminal* |
| `src/main/files.ts` | SFTP, FTP y FTPS | `npm run test:e2e`, paso *download over SFTP* |
| `src/main/tunnels.ts` | Túneles | `npm run test:e2e`, paso *local tunnel* |
| `src/main/gateway.ts`, `rdcleanpath.ts` | Puente de RDP y VNC | `npm run test:e2e`, paso *RDP engine*; la sesión completa se prueba con un servidor RDP |
| `src/main/web.ts`, `src/browser` | Acceso desde el navegador | `npm run test:browser` |
| `src/main/updates.ts` | Buscar e instalar versiones nuevas | `npm run test:update` |
| `electron-builder.yml` | Instaladores | `npm run test:packaged` |
