import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets');
const dst = path.resolve(__dirname, 'CheckersRoyale', 'www');

if (!fs.existsSync(src)) {
  throw new Error(`Missing shared web bundle at ${src}. Run python3 tools/build_html.py first.`);
}

fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log(`Synced shared assets to ${dst}`);
