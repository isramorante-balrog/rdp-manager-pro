declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string, options?: { shared?: boolean; credentials?: { username?: string; password?: string; target?: string } });
    scaleViewport: boolean; resizeSession: boolean; clipViewport: boolean; viewOnly: boolean; focusOnClick: boolean; background: string; qualityLevel: number; compressionLevel: number; showDotCursor: boolean;
    disconnect(): void; focus(): void; blur(): void; sendCredentials(c: { username?: string; password?: string; target?: string }): void; approveServer(): void;
    sendKey(keysym: number, code: string | null, down?: boolean): void; sendCtrlAltDel(): void; clipboardPasteFrom(text: string): void;
  }
}
declare module '*.wasm?url' { const u: string; export default u; }
declare module '*.css';
