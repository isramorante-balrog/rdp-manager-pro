// node-pty publishes its macOS helper without the execute bit, and no local terminal opens without it.
import { chmodSync, existsSync } from 'node:fs';

for (const arch of ['arm64', 'x64']) {
  const f = new URL(`../node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`, import.meta.url);
  if (existsSync(f)) chmodSync(f, 0o755);
}
