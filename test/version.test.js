import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Every local file the page loads must carry the same ?v= stamp (see scripts/bump-version.mjs),
// otherwise browsers can mix cached old files with new ones after a deploy.
test('all local references carry one version stamp', () => {
  const files = ['index.html', ...readdirSync('src').filter((f) => f.endsWith('.js')).map((f) => `src/${f}`)];
  const versions = new Set();
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const refs = [...text.matchAll(/(?:href|src)="((?!https?:)[^"]+\.(?:js|css|svg)[^"]*)"|from '(\.[^']+)'/g)].map((m) => m[1] || m[2]);
    for (const ref of refs) {
      const v = /\?v=([\w.-]+)$/.exec(ref);
      assert.ok(v, `${f}: "${ref}" has no ?v= stamp`);
      versions.add(v[1]);
    }
  }
  assert.equal(versions.size, 1, `mixed stamps: ${[...versions].join(', ')}`);
});
