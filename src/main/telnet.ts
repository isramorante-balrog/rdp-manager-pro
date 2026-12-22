import type { Duplex } from 'node:stream';

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240;
const ECHO = 1, SGA = 3, TTYPE = 24, NAWS = 31;

/** Telnet option negotiation; keeps its state across chunks. */
export class Telnet {
  private st: 'data' | 'iac' | 'opt' | 'sb' | 'sbiac' = 'data';
  private cmd = 0;
  private sb: number[] = [];
  private naws = false;
  private last = new Map<string, number>();

  constructor(private sock: Pick<Duplex, 'write'>, private cols: number, private rows: number) {}

  private reply(cmd: number, opt: number): void {
    const k = `${cmd === DO || cmd === DONT ? 'them' : 'us'}/${opt}`;
    if (this.last.get(k) === cmd) return; // repeating an agreed state would loop
    this.last.set(k, cmd);
    this.sock.write(Buffer.from([IAC, cmd, opt]));
  }

  feed(chunk: Buffer): Buffer {
    const out: number[] = [];
    for (const b of chunk) {
      switch (this.st) {
        case 'data': if (b === IAC) this.st = 'iac'; else out.push(b); break;
        case 'iac':
          if (b === IAC) { out.push(IAC); this.st = 'data'; }
          else if (b >= WILL && b <= DONT) { this.cmd = b; this.st = 'opt'; }
          else if (b === SB) { this.sb = []; this.st = 'sb'; }
          else this.st = 'data';
          break;
        case 'opt': this.option(this.cmd, b); this.st = 'data'; break;
        case 'sb': if (b === IAC) this.st = 'sbiac'; else if (this.sb.length < 1024) this.sb.push(b); break;
        case 'sbiac':
          if (b === SE) { this.sub(); this.st = 'data'; }
          else { if (b === IAC) this.sb.push(IAC); this.st = 'sb'; }
          break;
      }
    }
    return Buffer.from(out);
  }

  private option(cmd: number, opt: number): void {
    if (cmd === WILL) this.reply(opt === ECHO || opt === SGA ? DO : DONT, opt);
    else if (cmd === WONT) this.reply(DONT, opt);
    else if (cmd === DONT) { if (opt === NAWS) this.naws = false; this.reply(WONT, opt); }
    else if (opt === NAWS) { this.naws = true; this.reply(WILL, NAWS); this.size(); }
    else this.reply(opt === TTYPE || opt === SGA ? WILL : WONT, opt);
  }

  private sub(): void {
    if (this.sb[0] === TTYPE && this.sb[1] === 1) this.sock.write(Buffer.concat([Buffer.from([IAC, SB, TTYPE, 0]), Buffer.from('xterm-256color'), Buffer.from([IAC, SE])]));
  }

  private size(): void {
    const v = [this.cols >> 8, this.cols & 255, this.rows >> 8, this.rows & 255].flatMap(x => x === IAC ? [IAC, IAC] : [x]);
    this.sock.write(Buffer.from([IAC, SB, NAWS, ...v, IAC, SE]));
  }

  resize(cols: number, rows: number): void { this.cols = cols; this.rows = rows; if (this.naws) this.size(); }

  write(s: string): void {
    const b: number[] = [];
    for (const x of Buffer.from(s, 'utf8')) { b.push(x); if (x === IAC) b.push(IAC); else if (x === 13) b.push(0); }
    this.sock.write(Buffer.from(b));
  }
}
