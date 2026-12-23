import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const ICONS_ROOT = path.join(REPO_ROOT, 'src/assets/icons');
const VIRO_WEB_ROOT = path.join(REPO_ROOT, 'node_modules/@reactvision/viro-web-renderer');
const EVAL_ROOT = process.env.GEOTAG_EVAL_ROOT || path.join(REPO_ROOT, 'harness/eval');
const EIGHTHWALL_DIST_ROOT = process.env.GEOTAG_8THWALL_DIST || null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ttf': 'font/ttf',
  '.css': 'text/css; charset=utf-8',
};

function parseArgs(argv) {
  const opts = { port: Number(process.env.PORT || 8443), cert: null, key: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
    if (argv[i] === '--cert' && argv[i + 1]) opts.cert = argv[++i];
    if (argv[i] === '--key' && argv[i + 1]) opts.key = argv[++i];
  }
  return opts;
}

/**
 * Parses categories and icons directly from compiled `src/assets/icons/catalog.ts`
 * without duplicating the 358-icon catalog into a second JSON file.
 */
function loadCatalogJson() {
  const tsPath = path.join(ICONS_ROOT, 'catalog.ts');
  const raw = fs.readFileSync(tsPath, 'utf-8');

  const categoriesBlock = raw.match(/export const ENGINEERING_CATEGORIES[\s\S]*?= (\[[\s\S]*?\n\]);/);
  const categories = categoriesBlock
    ? Function(`"use strict"; return (${categoriesBlock[1]});`)()
    : [];

  const icons = [];
  const iconRegex = /\{\s*id:\s*("[^"]+"),\s*name:\s*("[^"]+"),(?:\s*subtitle:\s*("[^"]*"),)?\s*label:\s*("[^"]+"),\s*categoryId:\s*("[^"]+"),\s*categoryName:\s*("[^"]+"),\s*subcategoryId:\s*("[^"]+"),\s*subcategoryName:\s*("[^"]+"),\s*source:\s*require\(("[^"]+")\),\s*defaultScale:\s*(\[[^\]]+\]),?\s*\}/g;

  let m;
  while ((m = iconRegex.exec(raw)) !== null) {
    const rel = JSON.parse(m[9]).replace(/^\.\//, '');
    icons.push({
      id: JSON.parse(m[1]),
      name: JSON.parse(m[2]),
      ...(m[3] ? { subtitle: JSON.parse(m[3]) } : {}),
      label: JSON.parse(m[4]),
      categoryId: JSON.parse(m[5]),
      categoryName: JSON.parse(m[6]),
      subcategoryId: JSON.parse(m[7]),
      subcategoryName: JSON.parse(m[8]),
      url: `/icons/${rel}`,
      defaultScale: JSON.parse(m[10]),
    });
  }

  return { categories, icons };
}

function safeJoin(root, urlSubPath) {
  const normalized = path.normalize(decodeURIComponent(urlSubPath)).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.join(root, normalized);
  if (!full.startsWith(root)) return null;
  return full;
}

function computeBuildId() {
  const distFiles = [
    path.join(__dirname, 'dist/harness/web/app.js'),
    path.join(__dirname, 'dist/src/core/placement.js'),
    path.join(__dirname, 'dist/src/adapters/web/ViroWebARAdapter.js'),
  ];
  let newest = 0;
  for (const f of distFiles) {
    try {
      newest = Math.max(newest, fs.statSync(f).mtimeMs);
    } catch {
      // Ignore missing build artifact
    }
  }
  if (!newest) return String(Date.now());
  const d = new Date(newest);
  return d.toISOString().replace(/[-:TZ.]/g, '').slice(8, 14); // HHMMSS UTC
}

function serveFile(res, filePath, buildId) {
  let target = filePath;
  if (!fs.existsSync(target) && fs.existsSync(`${target}.js`)) {
    target = `${target}.js`;
  }
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const isStaticBinary = ext === '.wasm' || ext === '.png' || ext === '.ttf';
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isStaticBinary
      ? 'public, max-age=3600'
      : 'no-store, no-cache, must-revalidate, max-age=0',
    ...(isStaticBinary ? {} : { Pragma: 'no-cache', Expires: '0' }),
    ...(buildId ? { 'X-Build-Id': buildId } : {}),
  };

  if (ext === '.html' && buildId) {
    const html = fs
      .readFileSync(target, 'utf-8')
      .replace(
        '<head>',
        `<head>\n    <meta name="geotag-build" content="${buildId}" />`,
      )
      .replace(
        '/dist/harness/web/app.js',
        `/dist/harness/web/app.js?v=${buildId}`,
      );
    res.writeHead(200, headers);
    res.end(html);
    return;
  }

  res.writeHead(200, headers);
  fs.createReadStream(target).pipe(res);
}

const geoCache = new Map();
let lastGeoReqMs = 0;

async function handleReverseGeocode(reqUrl, res) {
  const parsed = new URL(reqUrl, 'http://localhost');
  const lat = Number(parsed.searchParams.get('lat'));
  const lon = Number(parsed.searchParams.get('lon'));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Invalid lat/lon coordinates' }));
    return;
  }

  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = geoCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'HIT' });
    res.end(cached.body);
    return;
  }

  // Respect Nominatim 1 req/sec policy
  const waitMs = Math.max(0, 1100 - (Date.now() - lastGeoReqMs));
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  lastGeoReqMs = Date.now();

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const upstreamUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lon.toFixed(6))}&addressdetails=1`;
    const upstream = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': 'GeoTag-AR-TestHarness/0.1 (validation)',
        'Accept-Language': 'en',
      },
      signal: controller.signal,
    });
    const body = await upstream.text();
    if (upstream.ok) {
      geoCache.set(key, { body, expiresAt: Date.now() + 5 * 60_000 });
      if (geoCache.size > 100) {
        const oldest = geoCache.keys().next().value;
        if (oldest !== undefined) geoCache.delete(oldest);
      }
    }
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'MISS' });
    res.end(body);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    res.writeHead(isAbort ? 504 : 502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: isAbort ? 'Geocoding timeout' : 'Geocoding upstream error' }));
  } finally {
    clearTimeout(timeoutId);
  }
}

const catalogJson = JSON.stringify(loadCatalogJson());
const handler = (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const buildId = computeBuildId();

  if (urlPath === '/' || urlPath === '/index.html') {
    serveFile(res, path.join(__dirname, 'index.html'), buildId);
    return;
  }
  if (urlPath === '/api/catalog') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(catalogJson);
    return;
  }
  if (urlPath === '/api/reverse-geocode') {
    void handleReverseGeocode(req.url || '/', res);
    return;
  }
  if (urlPath.startsWith('/dist/')) {
    const file = safeJoin(path.join(__dirname, 'dist'), urlPath.slice('/dist/'.length));
    if (file) serveFile(res, file, buildId);
    else res.writeHead(403).end('Forbidden');
    return;
  }
  if (urlPath.startsWith('/viro-web/')) {
    const file = safeJoin(VIRO_WEB_ROOT, urlPath.slice('/viro-web/'.length));
    if (file) serveFile(res, file, buildId);
    else res.writeHead(403).end('Forbidden');
    return;
  }
  if (urlPath.startsWith('/icons/')) {
    const file = safeJoin(ICONS_ROOT, urlPath.slice('/icons/'.length));
    if (file) serveFile(res, file, buildId);
    else res.writeHead(403).end('Forbidden');
    return;
  }
  if (EVAL_ROOT && urlPath.startsWith('/eval/')) {
    const file = safeJoin(EVAL_ROOT, urlPath.slice('/eval/'.length));
    if (file) serveFile(res, file, buildId);
    else res.writeHead(403).end('Forbidden');
    return;
  }
  if (EIGHTHWALL_DIST_ROOT && urlPath.startsWith('/eval-8thwall/')) {
    const file = safeJoin(EIGHTHWALL_DIST_ROOT, urlPath.slice('/eval-8thwall/'.length));
    if (file) serveFile(res, file, buildId);
    else res.writeHead(403).end('Forbidden');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
};

const opts = parseArgs(process.argv.slice(2));
let server;
let scheme = 'http';
if (opts.cert && opts.key) {
  server = https.createServer(
    { cert: fs.readFileSync(opts.cert), key: fs.readFileSync(opts.key) },
    handler,
  );
  scheme = 'https';
} else {
  server = http.createServer(handler);
}

server.listen(opts.port, '0.0.0.0', () => {
  console.log(`GeoTag AR WebAR Harness running:`);
  console.log(`  Local:   ${scheme}://localhost:${opts.port}`);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log(`  Network: ${scheme}://${iface.address}:${opts.port}`);
      }
    }
  }
  if (scheme === 'http') {
    console.log('  Note: Mobile browsers require HTTPS for camera/IMU/GPS. Pass --cert and --key or use an HTTPS tunnel.');
  }
});
