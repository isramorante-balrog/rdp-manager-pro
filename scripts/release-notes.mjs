// Prints the section of CHANGELOG.md for one version: node scripts/release-notes.mjs 1.1.0
import { readFileSync } from 'node:fs';

const version = process.argv[2]?.replace(/^v/, '');
const part = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split(/^## /m).find(s => s.startsWith(`${version}\n`));
if (!part) { console.error(`CHANGELOG.md has no section for ${version}`); process.exit(1); }
console.log(part.slice(part.indexOf('\n')).trim());
