/* Minimal Safari Touch Icons Cache bridge for Node.js (macOS)
 * Same API as favman-bridge.py, uses only Node built-ins.
 * Run: node bridge/favman-bridge.js [--port 8765]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const port = (() => {
  const i = process.argv.indexOf('--port');
  return i >= 0 ? Number(process.argv[i + 1]) : 8765;
})();
const preview = process.argv.includes('--preview');
const MAX_UPLOAD = 12 * 1024 * 1024;
const DB_NAME = 'TouchIconCacheSettings.db';
const SCHEMA = `CREATE TABLE IF NOT EXISTS cache_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, host TEXT NOT NULL UNIQUE,
  last_request_date REAL NOT NULL, last_request_was_in_user_loaded_page BOOLEAN NOT NULL DEFAULT 0,
  request_count INTEGER NOT NULL DEFAULT 0, icon_is_in_cache BOOLEAN NOT NULL DEFAULT 0,
  download_status_flags INTEGER NOT NULL DEFAULT 0, extracted_color BLOB NULL,
  transparency_analysis_result INTEGER NOT NULL DEFAULT 0, uuid TEXT NULL,
  last_response_status_code INTEGER NOT NULL DEFAULT 0);`;

const cacheDir = () => path.join(os.homedir(), 'Library', preview ? 'SafariTechnologyPreview' : 'Safari', 'Touch Icons Cache');
const dbPath = () => path.join(cacheDir(), DB_NAME);
const imagesDir = () => path.join(cacheDir(), 'Images');
const md5 = (host) => crypto.createHash('md5').update(host, 'utf8').digest('hex').toUpperCase() + '.png';

function run(cmd, args, cb) {
  execFile(cmd, args, { stdio: 'ignore', windowsHide: true }, (err) => {
    if (err) console.error('[bridge]', cmd, err.message);
    cb && cb();
  });
}
function setImmutable(p, state, cb) {
  if (!fs.existsSync(p)) return cb && cb();
  run('chflags', [state ? 'uchg' : 'nouchg', p], cb);
}
function unlockCache(cb) {
  setImmutable(imagesDir(), false, () => setImmutable(cacheDir(), false, cb));
}
function lockImages(cb) {
  setImmutable(imagesDir(), true, cb);
}
function restartSafari() {
  const app = preview ? 'Safari Technology Preview' : 'Safari';
  run('osascript', ['-e', `tell application "${app}" to quit`], () => {
    setTimeout(() => { try { spawn('open', ['-a', app], { stdio: 'ignore' }).unref(); } catch {} }, 600);
  });
}
function ensureCache() {
  fs.mkdirSync(imagesDir(), { recursive: true });
  if (!fs.existsSync(dbPath())) sqlite(db => { db.exec(SCHEMA); db.close(); });
}

// sqlite3 CLI via temp SQL file (no shell interpolation)
function sqlite(fn) {
  const tmp = path.join(os.tmpdir(), 'favman-' + crypto.randomBytes(6).toString('hex') + '.sql');
  const out = path.join(os.tmpdir(), 'favman-' + crypto.randomBytes(6).toString('hex') + '.json');
  let sql = '';
  fn({
    exec(s) { sql += s + '\n'; },
    outFile: out
  });
  try {
    fs.writeFileSync(tmp, sql, 'utf8');
    // Read-only opens never fight Safari for the WAL/shm lock.
    // Detect writes anywhere in the SQL (dot-commands like .output come first).
    const readOnly = !/\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)\b/i.test(sql);
    const args = ['-bail', '-json', ...(readOnly ? ['-readonly'] : []), dbPath(), '.read ' + tmp];
    // If output file requested, prepend .mode and .output
    if (sql.includes('__OUTPUT__')) {
      const finalSql = sql.replace('__OUTPUT__', '.output ' + out);
      fs.writeFileSync(tmp, finalSql, 'utf8');
      const r = require('child_process').spawnSync('/usr/bin/sqlite3', args, { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr || 'sqlite error');
      return fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8') || '[]') : [];
    }
    const r = require('child_process').spawnSync('/usr/bin/sqlite3', args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr || 'sqlite error');
    return [];
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
    try { fs.unlinkSync(out); } catch {}
  }
}

function readSites() {
  if (!fs.existsSync(dbPath())) return [];
  return sqlite(db => {
    db.exec('__OUTPUT__');
    db.exec('SELECT host, transparency_analysis_result, icon_is_in_cache FROM cache_settings ORDER BY id DESC;');
  }).map(r => {
    const file = path.join(imagesDir(), md5(r.host));
    let icon = null;
    if (fs.existsSync(file)) icon = 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
    return { host: r.host, transparency: r.transparency_analysis_result || 0, iconIsInCache: !!r.icon_is_in_cache, icon };
  });
}

// Read Safari's Favorites / Bookmarks bar from the binary plist using macOS Python.
const BOOKMARKS_PY = `
import plistlib, sys, urllib.parse, json
try:
    d = plistlib.load(open(sys.argv[1], 'rb'))
except Exception:
    print('[]'); sys.exit(0)
out = []
seen = set()
def walk(n):
    if n.get('WebBookmarkType') == 'WebBookmarkTypeLeaf':
        u = n.get('URLString', '') or ''
        h = urllib.parse.urlparse(u).hostname or ''
        if h and h not in seen:
            seen.add(h)
            out.append({'title': (n.get('URIDictionary') or {}).get('title', ''), 'url': u, 'host': h.lower()})
    for c in n.get('Children', []):
        walk(c)
for c in d.get('Children', []):
    if c.get('Title') == 'BookmarksBar':
        walk(c)
print(json.dumps(out, ensure_ascii=False))
`;

function readBookmarks() {
  const plist = path.join(os.homedir(), 'Library', 'Safari', 'Bookmarks.plist');
  if (!fs.existsSync(plist)) return [];
  const r = spawnSync('python3', ['-c', BOOKMARKS_PY, plist], { encoding: 'utf8', timeout: 10000 });
  if (r.status !== 0) throw new Error(r.stderr || 'bookmarks read failed');
  try { return JSON.parse(r.stdout || '[]'); } catch { return []; }
}

function readBookmarkSites() {
  const cache = new Map(readSites().map(s => [s.host.toLowerCase(), s]));
  const result = [];
  for (const b of readBookmarks()) {
    const h = b.host;
    let hit = cache.get(h);
    if (!hit) {
      const alt = h.startsWith('www.') ? h.slice(4) : 'www.' + h;
      hit = cache.get(alt);
    }
    result.push({
      host: hit ? hit.host : h,
      title: b.title || h,
      url: b.url,
      transparency: hit ? hit.transparency : 1,
      iconIsInCache: hit ? hit.iconIsInCache : false,
      icon: hit ? hit.icon : null,
      inCache: !!hit
    });
  }
  return result;
}

function esc(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
function pngSize(buf) { return [buf.readUInt32BE(16), buf.readUInt32BE(20)]; }
function isPng(buf) { return buf.length >= 24 && buf.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])); }

function send(res, code, obj, ctype, req) {
  const body = Buffer.isBuffer(obj) ? obj : Buffer.from(JSON.stringify(obj), 'utf8');
  const headers = { 'Content-Type': ctype || 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' };
  // Allow the standalone single-file HTML opened from file:// to talk to localhost
  const origin = req && req.headers && req.headers.origin;
  if (!origin || origin === 'null' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin || '*';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  res.writeHead(code, headers);
  res.end(body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  const chunks = [];
  req.on('data', c => { chunks.push(c); if (Buffer.concat(chunks).length > MAX_UPLOAD) req.destroy(); });
  req.on('end', () => {
    if (req.method === 'OPTIONS') return send(res, 204, Buffer.alloc(0), 'text/plain', req);
    let payload = {};
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
    try {
      if (p === '/api/status') return send(res, 200, {
        ok: true, mode: 'local', platform: process.platform, cacheDir: cacheDir(),
        exists: fs.existsSync(cacheDir()), dbExists: fs.existsSync(dbPath()), preview
      }, undefined, req);
      if (p === '/api/debug') {
        let readLen = -1, readErr = null;
        try { readLen = fs.readFileSync(dbPath()).length; } catch (e) { readErr = e.message; }
        const r = require('child_process').spawnSync('/usr/bin/sqlite3', ['-readonly', dbPath(), 'select count(*) from cache_settings;'], { encoding: 'utf8' });
        return send(res, 200, { home: process.env.HOME, uid: process.getuid(), readLen, readErr, sqliteStatus: r.status, sqliteOut: r.stdout, sqliteErr: r.stderr }, undefined, req);
      }
      if (p === '/api/init') {
        try {
          ensureCache();
        } catch (e) {
          const msg = String(e.message || e);
          return send(res, 200, { ok: false, error: msg, needGrant: /EPERM|authorization denied|operation not permitted/i.test(msg) }, undefined, req);
        }
        return unlockCache(() => send(res, 200, { ok: true, cacheDir: cacheDir() }, undefined, req));
      }
      if (p === '/api/__bridge_start__' && port === 8765) {
        spawn(process.execPath, [__filename, '--port', '8765'], { detached: true, stdio: 'ignore' }).unref();
        return send(res, 200, { ok: true }, undefined, req);
      }
      if (p === '/api/grant') {
        // Launch the NSOpenPanel helper so macOS TCC grants this app access
        const helper = path.join(__dirname, 'grant_access');
        if (!fs.existsSync(helper)) return send(res, 200, { ok: false, error: '授权助手不可用' }, undefined, req);
        const r = spawnSync(helper, [], { encoding: 'utf8', timeout: 180000 });
        const out = (r.stdout || '').trim();
        const ok = out.startsWith('GRANTED');
        return send(res, 200, { ok, output: out, error: ok ? null : (out || r.stderr || '未获得授权') }, undefined, req);
      }
      if (p === '/api/bookmarks') {
        try {
          return send(res, 200, { ok: true, sites: readBookmarkSites() }, undefined, req);
        } catch (e) {
          const msg = String(e.message || e);
          const needGrant = /EPERM|authorization denied|operation not permitted/i.test(msg);
          return send(res, 200, { ok: false, error: msg, needGrant }, undefined, req);
        }
      }
      if (p === '/api/sites' || p === '/api/export') {
        ensureCache();
        try {
          return send(res, 200, { ok: true, sites: readSites() }, undefined, req);
        } catch (e) {
          const msg = String(e.message || e);
          const needGrant = /EPERM|authorization denied|operation not permitted/i.test(msg);
          return send(res, 200, { ok: false, error: msg, needGrant }, undefined, req);
        }
      }
      if (p === '/api/icon') {
        const host = payload.host || '';
        const raw = Buffer.from(String(payload.png || '').split(',')[1] || String(payload.png || ''), 'base64');
        if (!host || !isPng(raw)) throw new Error('只支持 PNG 图标');
        const [w, h] = pngSize(raw);
        if (w < 64 || h < 64 || w > 1024 || h > 1024) throw new Error('PNG 尺寸需在 64–1024px 之间');
        ensureCache();
        unlockCache(() => {
          const dest = path.join(imagesDir(), md5(host));
          fs.writeFileSync(dest + '.tmp', raw);
          fs.renameSync(dest + '.tmp', dest);
          const now = Date.now() / 1000 - 978307200;
          sqlite(db => db.exec(
            `UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ${esc(host)};` +
            `INSERT INTO cache_settings (host, last_request_date, request_count, icon_is_in_cache, download_status_flags, transparency_analysis_result, last_response_status_code) ` +
            `SELECT ${esc(host)}, ${now}, 1, 1, 1, 1, 200 WHERE NOT EXISTS (SELECT 1 FROM cache_settings WHERE host = ${esc(host)});`
          ));
          lockImages(() => send(res, 200, { ok: true, host, width: w, height: h, icon: 'data:image/png;base64,' + raw.toString('base64') }, undefined, req));
        });
        return;
      }
      if (p === '/api/style') {
        const value = Number(payload.transparency);
        if (![0, 1, 2, 3, 4].includes(value)) throw new Error('无效的样式值');
        ensureCache();
        unlockCache(() => {
          sqlite(db => db.exec(`UPDATE cache_settings SET transparency_analysis_result = ${value} WHERE host = ${esc(payload.host)};`));
          send(res, 200, { ok: true }, undefined, req);
        });
        return;
      }
      if (p === '/api/delete-site' || p === '/api/remove-icon') {
        ensureCache();
        unlockCache(() => {
          sqlite(db => db.exec(p === '/api/delete-site'
            ? `DELETE FROM cache_settings WHERE host = ${esc(payload.host)};`
            : `UPDATE cache_settings SET icon_is_in_cache = 0 WHERE host = ${esc(payload.host)};`));
          const f = path.join(imagesDir(), md5(payload.host));
          if (fs.existsSync(f)) fs.unlinkSync(f);
          send(res, 200, { ok: true }, undefined, req);
        });
        return;
      }
      if (p === '/api/clean') {
        ensureCache();
        unlockCache(() => {
          const rows = sqlite(db => { db.exec('__OUTPUT__'); db.exec('SELECT host FROM cache_settings;'); });
          sqlite(db => db.exec('DELETE FROM cache_settings WHERE icon_is_in_cache = 0 OR icon_is_in_cache IS NULL;'));
          const keep = new Set(rows.map(r => md5(r.host)));
          let removed = 0;
          for (const f of fs.readdirSync(imagesDir())) {
            if (f.endsWith('.png') && !keep.has(f)) { fs.unlinkSync(path.join(imagesDir(), f)); removed++; }
          }
          send(res, 200, { ok: true, removedOrphans: removed }, undefined, req);
        });
        return;
      }
      if (p === '/api/import') {
        ensureCache();
        unlockCache(() => {
          const now = Date.now() / 1000 - 978307200;
          const lines = [];
          for (const s of (payload.sites || [])) {
            if (!s.host) continue;
            const t = Number(s.transparency || 0);
            lines.push(`INSERT OR IGNORE INTO cache_settings (host,last_request_date,request_count,icon_is_in_cache,download_status_flags,transparency_analysis_result,last_response_status_code) VALUES (${esc(s.host)},${now},1,0,1,${t},200);`);
            lines.push(`UPDATE cache_settings SET transparency_analysis_result = ${t} WHERE host = ${esc(s.host)};`);
            if (s.icon) {
              const raw = Buffer.from(String(s.icon).split(',')[1] || String(s.icon), 'base64');
              if (isPng(raw)) {
                fs.writeFileSync(path.join(imagesDir(), md5(s.host)), raw);
                lines.push(`UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ${esc(s.host)};`);
              }
            }
          }
          sqlite(db => lines.forEach(l => db.exec(l)));
          send(res, 200, { ok: true }, undefined, req);
        });
        return;
      }
      if (p === '/api/lock') {
        unlockCache(() => payload.locked ? lockImages(() => send(res, 200, { ok: true }, undefined, req)) : send(res, 200, { ok: true }, undefined, req));
        return;
      }
      if (p === '/api/reset') {
        unlockCache(() => {
          fs.rmSync(cacheDir(), { recursive: true, force: true });
          restartSafari();
          send(res, 200, { ok: true }, undefined, req);
        });
        return;
      }
      if (p === '/api/restart-safari') { restartSafari(); return send(res, 200, { ok: true }, undefined, req); }
      // Static files
      const rel = decodeURIComponent(p).replace(/^\/+/, '') || 'index.html';
      const full = path.resolve(ROOT, rel);
      if (!full.startsWith(ROOT + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return send(res, 404, { ok: false, error: 'not found' }, undefined, req);
      const ext = path.extname(full).toLowerCase();
      const ctype = { '.js': 'application/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
      send(res, 200, fs.readFileSync(full), ctype, req);
    } catch (e) {
      send(res, 500, { ok: false, error: e.message }, undefined, req);
    }
  });
});

server.listen(port, '127.0.0.1', () => console.log('Favman Web bridge (Node) at http://127.0.0.1:' + port + '/'));
