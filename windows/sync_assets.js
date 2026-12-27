const fs = require('node:fs');
const path = require('node:path');

const src = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets');
const dst = path.resolve(__dirname, 'assets');

fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log(`Synced assets to ${dst}`);
