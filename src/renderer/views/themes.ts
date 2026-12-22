import type { ITheme } from '@xterm/xterm';
const t = (background: string, foreground: string, cursor: string, sel: string, c: string): ITheme => {
  const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = c.split(' ').map(x => '#' + x);
  return { background, foreground, cursor, selectionBackground: sel, black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite };
};
export const THEMES: Record<string, ITheme> = {
  ember: t('#101216', '#d8dce3', '#e8843c', '#4a3421', '1d2026 e5604d 6fbf73 e0a944 5b9cf0 b98be0 4fb8c4 c9ced6 5c6470 ff7e6b 8ed992 f5c469 82b6ff d0a8f2 74d3de f3f5f8'),
  dracula: t('#282a36', '#f8f8f2', '#f8f8f2', '#44475a', '21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff'),
  nord: t('#2e3440', '#d8dee9', '#d8dee9', '#434c5e', '3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 4c566a bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4'),
  solarized: t('#002b36', '#93a1a1', '#93a1a1', '#073642', '073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 586e75 cb4b16 859900 b58900 839496 6c71c4 93a1a1 fdf6e3'),
  paper: t('#fbfaf7', '#2b2d31', '#c25f1c', '#e9d9c8', '2b2d31 b83227 2f7d3a 8f6400 1f5fae 8a3f9e 147581 8d9199 6b7078 cf4436 3d9449 a87807 3275c8 a056b4 22909e 4a4d53'),
};
