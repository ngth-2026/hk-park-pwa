import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readPngDimensions(buf) {
  // PNG signature is 8 bytes, IHDR chunk length (4) + 'IHDR' (4) + width (4 BE) + height (4 BE)
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'invalid PNG signature');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('vite.config.js uses relative base path for GitHub Pages subpath hosting', async () => {
  const cfg = await readFile(path.join(ROOT, 'vite.config.js'), 'utf8');
  assert.match(cfg, /base:\s*['"]\.\/['"]/);
});

test('index.html contains all required iPhone Safari PWA meta tags and relative links', async () => {
  const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /maximum-scale=1\.0,\s*user-scalable=no,\s*viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-capable"\s+content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style"\s+content="black-translucent"/);
  assert.match(html, /name="apple-mobile-web-app-title"\s+content="香港泊車"/);
  assert.match(html, /href="\.\/apple-touch-icon\.png"/);
  assert.match(html, /href="\.\/manifest\.json"/);
});

test('public/manifest.json and generated PNG icons match required specs and dimensions', async () => {
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'public/manifest.json'), 'utf8'));
  assert.equal(manifest.name, '香港即時泊車查詢');
  assert.equal(manifest.short_name, '香港泊車');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');

  const iconSrcs = manifest.icons.map((i) => i.src);
  assert.ok(iconSrcs.includes('./icon-192.png'));
  assert.ok(iconSrcs.includes('./icon-512.png'));

  const expected = [
    ['public/apple-touch-icon.png', 180, 180],
    ['public/icon-192.png', 192, 192],
    ['public/icon-512.png', 512, 512],
  ];
  for (const [rel, w, h] of expected) {
    const buf = await readFile(path.join(ROOT, rel));
    const dim = readPngDimensions(buf);
    assert.deepEqual(dim, { width: w, height: h }, `${rel} dimensions mismatch`);
  }
});

test('GitHub Actions workflows are properly configured and chained', async () => {
  const deployYml = await readFile(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  const metersYml = await readFile(path.join(ROOT, '.github/workflows/update-meters.yml'), 'utf8');
  const carparksYml = await readFile(path.join(ROOT, '.github/workflows/update-carparks.yml'), 'utf8');

  assert.match(deployYml, /pages:\s*write/);
  assert.match(deployYml, /id-token:\s*write/);
  assert.match(deployYml, /contents:\s*read/);
  assert.match(deployYml, /actions\/configure-pages@/);
  assert.match(deployYml, /actions\/upload-pages-artifact@/);
  assert.match(deployYml, /actions\/deploy-pages@/);
  assert.match(deployYml, /workflow_run:/);
  assert.match(deployYml, /Update HK Parking Meters Data/);
  assert.match(deployYml, /Update HK Merged Carparks Data/);

  assert.match(metersYml, /name:\s*Update HK Parking Meters Data/);
  assert.match(metersYml, /contents:\s*write/);

  assert.match(carparksYml, /name:\s*Update HK Merged Carparks Data/);
  assert.match(carparksYml, /cron:\s*['"]0 20 \* \* \*['"]/);
  assert.match(carparksYml, /contents:\s*write/);

  await assert.rejects(() => access(path.join(ROOT, '.github/workflows/deploy-pages.yml')));
  await assert.rejects(() => access(path.join(ROOT, '.github/workflows/update-private-carparks.yml')));
});

test('dist/ build contains zero root-absolute asset/data/icon/manifest paths', async () => {
  const distHtml = await readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
  const distManifest = await readFile(path.join(ROOT, 'dist/manifest.json'), 'utf8');

  const absPattern = /["']\/(assets|data|icons?|apple-touch-icon|manifest|sw\.js)/;
  assert.doesNotMatch(distHtml, absPattern, 'dist/index.html contains root-absolute path');
  assert.doesNotMatch(distManifest, absPattern, 'dist/manifest.json contains root-absolute path');
});
