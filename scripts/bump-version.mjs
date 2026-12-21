// Cache-busting: GitHub Pages lets browsers cache files for 10 minutes, so after a deploy a
// visitor could get the new index.html with an old app.js or style.css (a broken mix).
// Every local file reference carries ?v=<version>; this script stamps a new version everywhere.
// Usage: node scripts/bump-version.mjs [version]   (default: current UTC date-time)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2] || new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const files = ['index.html', ...readdirSync(join(root, 'src')).filter((f) => f.endsWith('.js')).map((f) => join('src', f))];
let count = 0;
for (const f of files) {
  const path = join(root, f);
  const before = readFileSync(path, 'utf8');
  const after = before.replace(/(\.(?:js|css|svg))\?v=[\w.-]+/g, (_, ext) => {
    count++;
    return `${ext}?v=${version}`;
  });
  if (after !== before) writeFileSync(path, after);
}
console.log(`Stamped version ${version} on ${count} references.`);
