import type { Events, Item, Lang, Rpc } from '../shared/types.ts';

interface Bridge {
  platform: string;
  /** True in a normal browser, missing in the app window. */
  browser?: boolean;
  call(ch: string, ...a: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  quick(text: string): Promise<Item | null>;
  on(ch: string, f: (...a: never[]) => void): () => void;
  pathOf(f: File): Promise<string>;
}
declare global { interface Window { bridge: Bridge } }

export const platform = window.bridge.platform;
export const isMac = platform === 'darwin';
export const inBrowser = !!window.bridge.browser;
export const pathOf = (f: File): Promise<string> => window.bridge.pathOf(f);
export const quick = (t: string): Promise<Item | null> => window.bridge.quick(t);

export async function call<K extends keyof Rpc>(ch: K, ...a: Parameters<Rpc[K]>): Promise<ReturnType<Rpc[K]>> {
  const r = await window.bridge.call(ch, ...a);
  if (!r.ok) throw new Error(r.error);
  return r.value as ReturnType<Rpc[K]>;
}
export const on = <K extends keyof Events>(ch: K, f: (...a: Events[K]) => void): (() => void) => window.bridge.on(ch, f as (...a: never[]) => void);

let lang: Lang = navigator.language.startsWith('es') ? 'es' : 'en';
export const setLang = (l: Lang): void => { lang = l; document.documentElement.lang = l; };
export const L = (es: string, en: string): string => lang === 'es' ? es : en;

const ES: [RegExp, string][] = [
  [/^WRONG_PASSWORD$/, 'La contraseña no es correcta.'],
  [/^CANCELLED$/, 'Conexión cancelada.'],
  [/^AUTH_FAILED: (.*)$/, 'El servidor rechazó el usuario o la contraseña ($1).'],
  [/ECONNREFUSED/, 'El servidor rechazó la conexión. Revisa que el servicio esté encendido y el puerto sea correcto.'],
  [/ENOTFOUND|EAI_AGAIN/, 'No se encontró ese servidor. Revisa el nombre o la dirección.'],
  [/EHOSTUNREACH|ENETUNREACH/, 'No hay ruta hasta el servidor. Revisa tu red o VPN.'],
  [/ECONNRESET|server closed the connection/i, 'El servidor cerró la conexión.'],
  [/^Timed out connecting to (.*)$/, 'Se agotó el tiempo al conectar con $1.'],
  [/^Port (\d+) is already in use$/, 'El puerto $1 ya está ocupado en este equipo.'],
  [/needs at least 8 characters/, 'La contraseña necesita al menos 8 caracteres.'],
  [/Permission denied|EACCES/i, 'Permiso denegado.'],
  [/No such file|ENOENT/i, 'El archivo o la carpeta no existe.'],
  [/jump hosts form a loop/, 'Los saltos SSH forman un círculo.'],
  [/jump host no longer exists/, 'El salto SSH configurado ya no existe.'],
  [/cannot cross an SSH jump host/, 'FTP abre puertos de datos adicionales y no puede cruzar un salto SSH. Usa SFTP para este servidor.'],
  [/old RDP security without TLS/, 'Este servidor solo ofrece la seguridad RDP antigua sin TLS, que no es segura. Usa el cliente nativo si necesitas conectarte.'],
  [/requires network level authentication/, 'El servidor exige autenticación a nivel de red (NLA). Actívala en las opciones de la conexión.'],
  [/did not answer with RDP/, 'El servidor no respondió con RDP. Revisa el puerto.'],
  [/did not answer in time/, 'El servidor RDP no respondió a tiempo.'],
  [/not a text file/, 'No es un archivo de texto (UTF-8), así que no se puede editar aquí.'],
  [/too large to edit/, 'El archivo es demasiado grande para editarlo aquí (límite de 5 MB). Descárgalo.'],
  [/already exists/, 'Ya existe un elemento con ese nombre.'],
  [/no valid MAC/, 'Esta conexión no tiene una dirección MAC válida.'],
  [/format of this file was not recognised/, 'No se reconoció el formato de este archivo.'],
  [/fully encrypted/, 'El archivo está cifrado por completo. En mRemoteNG desactiva el cifrado completo del archivo y vuelve a guardarlo.'],
  [/Install FreeRDP/, 'Instala FreeRDP (xfreerdp) para usar el cliente nativo.'],
  [/Install "Windows App"/, 'Instala "Windows App" desde la App Store para usar el cliente nativo.'],
  [/native client cannot use the SSH/, 'El cliente nativo no puede usar el salto SSH. Crea un túnel y conéctate a él.'],
  [/Set a master password first/, 'Primero define una contraseña maestra: una bóveda ligada a este equipo no se puede abrir en otro.'],
  [/^There is no (.*)$/, 'No existe $1.'],
  [/passwords could not be decrypted/, 'Algunas contraseñas no se pudieron descifrar.'],
  [/^(\d+) (connections|sessions) .*skipped/, 'Se omitieron $1 conexiones de tipos no compatibles.'],
  [/^Key files are not copied/, 'Los archivos de llave no se copian. Funcionan con el agente SSH, o cárgalos como credencial guardada.'],
  [/^MobaXterm does not export/, 'MobaXterm no exporta contraseñas; se pedirán al conectar.'],
  [/^(\d+) passwords are tied/, '$1 contraseñas están ligadas al usuario de Windows que las guardó y no se pueden importar.'],
  [/Do this in the app window/, 'Haz esto desde la ventana de la aplicación.'],
  [/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/, 'No hay conexión con GitHub para buscar la versión nueva.'],
  [/^GitHub answered (\d+)/, 'GitHub respondió con el error $1. Inténtalo más tarde.'],
  [/does not match its fingerprint/, 'El archivo descargado no coincide con su huella, así que no se instaló.'],
  [/list of fingerprints/, 'No se pudo leer la lista de huellas de la versión nueva.'],
  [/^The download failed \((\d+)\)/, 'La descarga falló (error $1).'],
  [/pkexec|Not authorized|Request dismissed/, 'La instalación necesita la contraseña de administrador.'],
  [/^The app is not running$/, 'RDP Manager Pro no está abierto.'],
  [/uses an RD Gateway/, 'Esta conexión usa RD Gateway: ábrela con el cliente nativo o llega a ella con un salto SSH.'],
];
export function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (lang === 'en') return m === 'WRONG_PASSWORD' ? 'The password is not correct.' : m === 'CANCELLED' ? 'Connection cancelled.' : m.replace(/^AUTH_FAILED: (.*)$/, 'The server rejected the username or password ($1).');
  for (const [r, t] of ES) { const x = r.exec(m); if (x) return t.replace(/\$(\d)/g, (_s, n: string) => x[Number(n)] ?? ''); }
  return m;
}

export const bytes = (n: number): string => { if (n < 1024) return `${n} B`; const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3); return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`; };
export const when = (t: number): string => t ? new Date(t).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }) : '';
