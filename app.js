/* Favman Web — Safari 起始页图标管理器
 * 兼容 Safari Touch Icons Cache 的真实结构：
 *   ~/Library/Safari/Touch Icons Cache/TouchIconCacheSettings.db (cache_settings)
 *   ~/Library/Safari/Touch Icons Cache/Images/<MD5(host)>.png
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const qPort = new URLSearchParams(location.search).get('port');
  const isLocalOrigin = location.origin.startsWith('http://127.0.0.1') || location.origin.startsWith('http://localhost');
  const BRIDGE = qPort ? 'http://127.0.0.1:' + qPort : (isLocalOrigin ? location.origin : 'http://127.0.0.1:8765');

  const STYLES = {
    0: '玻璃 · 小 (Glass, small)',
    1: '透明 · 大 (Transparent, big)',
    2: '不透明 · 大 (Opaque, big)',
    3: '玻璃 · 大 (Glass, big)',
    4: '默认 / 未分析 (Select)'
  };

  const state = {
    mode: 'browser',       // 'browser' | 'local'
    source: 'bookmarks',   // 'bookmarks' | 'cache'
    sites: [],
    selected: null,
    search: '',
    localReady: false,
    preview: false,
    bridgePort: isLocalOrigin ? Number(location.port || 80) : 8765,
    sql: null,             // sql.js module
    db: null,              // sql.js Database (browser mode)
    zip: null,             // JSZip Images/ folder (browser mode)
    locked: false
  };

  /* ---------------- MD5 (UTF-8) ---------------- */
  function md5(str) {
    const input = new TextEncoder().encode(str);
    const bytes = new Uint8Array(((input.length + 8 + 63) >> 6) << 6);
    bytes.set(input);
    bytes[input.length] = 0x80;
    const bits = input.length * 8;
    const dv = new DataView(bytes.buffer);
    dv.setUint32(bytes.length - 8, bits >>> 0, true);
    dv.setUint32(bytes.length - 4, Math.floor(bits / 0x100000000), true);
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const K = new Uint32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
    const rotl = (v, s) => (v << s) | (v >>> (32 - s));
    for (let off = 0; off < bytes.length; off += 64) {
      const M = new Uint32Array(16);
      for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
      let A = a, B = b, C = c, D = d;
      for (let j = 0; j < 64; j++) {
        let F, g, s;
        if (j < 16) { F = (B & C) | (~B & D); g = j; s = S[j % 4]; }
        else if (j < 32) { F = (D & B) | (~D & C); g = (5 * j + 1) % 16; s = S[4 + j % 4]; }
        else if (j < 48) { F = B ^ C ^ D; g = (3 * j + 5) % 16; s = S[8 + j % 4]; }
        else { F = C ^ (B | ~D); g = (7 * j) % 16; s = S[12 + j % 4]; }
        const tmp = D;
        D = C; C = B;
        B = (B + rotl((A + F + K[j] + M[g]) | 0, s)) | 0;
        A = tmp;
      }
      a = (a + A) | 0; b = (b + B) | 0; c = (c + C) | 0; d = (d + D) | 0;
    }
    return [a, b, c, d].map(v =>
      Array.from(new Uint8Array(new Uint32Array([v]).buffer))
        .map(x => x.toString(16).padStart(2, '0')).join('')).join('').toUpperCase();
  }

  const iconName = (host) => md5(host) + '.png';

  function domainLabel(host) {
    const parts = host.toLowerCase().split('.');
    const multi = ['co.uk', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'com.hk', 'com.tw',
      'co.jp', 'ne.jp', 'or.jp', 'com.au', 'co.kr', 'com.sg', 'com.br', 'co.in', 'com.mx'];
    let n = parts.length;
    if (n >= 3 && multi.includes(parts.slice(-2).join('.'))) n = 3;
    else if (n >= 2) n = 2;
    let sld = parts[n - 2] || host;
    if ((sld === 'www' || sld === 'm') && parts.length > n) sld = parts[n - 1];
    return sld.charAt(0).toUpperCase() + sld.slice(1);
  }

  /* ---------------- UI helpers ---------------- */
  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('#toastWrap').append(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, 3400);
  }

  function modal(title, bodyHtml, buttons) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml;
    const actions = $('#modalActions');
    actions.innerHTML = '';
    buttons.forEach(b => {
      const btn = document.createElement('button');
      btn.className = 'btn ' + (b.cls || 'ghost');
      btn.textContent = b.label;
      btn.onclick = () => { $('#modal').hidden = true; if (b.onClick) b.onClick(); };
      actions.append(btn);
    });
    $('#modal').hidden = false;
  }

  const dataUrlToBytes = (url) => {
    const b64 = url.split(',')[1] || '';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const bytesToDataUrl = (bytes, mime = 'image/png') =>
    'data:' + mime + ';base64,' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));

  function isPng(bytes) {
    return bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 &&
      bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a;
  }
  function pngDimensions(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return [dv.getUint32(16), dv.getUint32(20)];
  }

  const IMAGE_EXTS = /\.(png|jpe?g|webp|gif|bmp|avif|svg|ico|tiff?|heic|heif)$/i;
  function isImageFile(f) {
    return (f.type && f.type.startsWith('image/')) || IMAGE_EXTS.test(f.name || '');
  }

  /* ---------------- Clarity / sharpness enhancement ----------------
   * Classic unsharp mask (USM) on premultiplied RGBA (no dark fringes on
   * transparent edges), plus progressive 2× upscaling for low-res favicons.
   */
  const SHARPEN_LEVELS = {
    off:    { amount: 0,   sigma: 0   },
    light:  { amount: 0.6, sigma: 0.9 },
    medium: { amount: 1.0, sigma: 1.1 },
    strong: { amount: 1.5, sigma: 1.4 }
  };

  function canvasPngBytes(c) {
    return new Promise((resolve, reject) =>
      c.toBlob(blob => blob ? blob.arrayBuffer().then(b => resolve(new Uint8Array(b))) : reject(new Error('PNG 转换失败')), 'image/png'));
  }

  // Step up small images by ≤2× each pass so interpolation keeps more detail.
  function progressiveUpscale(img, size) {
    const sw = img.naturalWidth || img.width || size;
    const sh = img.naturalHeight || img.height || size;
    let cur = img, cw = sw, ch = sh;
    while (size / Math.max(cw, ch) > 2) {
      const f = Math.min(2, size / Math.max(cw, ch));
      const nw = Math.max(1, Math.round(cw * f)), nh = Math.max(1, Math.round(ch * f));
      const step = document.createElement('canvas');
      step.width = nw; step.height = nh;
      const sctx = step.getContext('2d');
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(cur, 0, 0, nw, nh);
      cur = step; cw = nw; ch = nh;
    }
    const scale = size / Math.max(sw, sh);
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, (size - w) / 2, (size - h) / 2, w, h);
    return ctx;
  }

  function applyUnsharpMask(ctx, w, h, amount, sigma) {
    if (!amount || !sigma) return;
    const src = ctx.getImageData(0, 0, w, h).data;
    const n = w * h * 4;
    // Premultiply RGB by alpha so transparent edges never produce dark halos.
    const pm = new Float32Array(n);
    for (let i = 0; i < n; i += 4) {
      const a = src[i + 3] / 255;
      pm[i] = src[i] * a; pm[i + 1] = src[i + 1] * a; pm[i + 2] = src[i + 2] * a; pm[i + 3] = a;
    }
    const radius = Math.max(1, Math.round(sigma * 2));
    const kernel = new Float32Array(radius * 2 + 1);
    let ksum = 0;
    for (let k = -radius; k <= radius; k++) {
      const v = Math.exp(-(k * k) / (2 * sigma * sigma));
      kernel[k + radius] = v; ksum += v;
    }
    for (let k = 0; k < kernel.length; k++) kernel[k] /= ksum;

    const tmp = new Float32Array(n), blur = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k));
          const idx = (y * w + xx) * 4, kw = kernel[k + radius];
          r += pm[idx] * kw; g += pm[idx + 1] * kw; b += pm[idx + 2] * kw; a += pm[idx + 3] * kw;
        }
        const di = (y * w + x) * 4;
        tmp[di] = r; tmp[di + 1] = g; tmp[di + 2] = b; tmp[di + 3] = a;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = -radius; k <= radius; k++) {
          const yy = Math.min(h - 1, Math.max(0, y + k));
          const idx = (yy * w + x) * 4, kw = kernel[k + radius];
          r += tmp[idx] * kw; g += tmp[idx + 1] * kw; b += tmp[idx + 2] * kw; a += tmp[idx + 3] * kw;
        }
        const di = (y * w + x) * 4;
        blur[di] = r; blur[di + 1] = g; blur[di + 2] = b; blur[di + 3] = a;
      }
    }
    const out = ctx.createImageData(w, h);
    const dst = out.data;
    for (let i = 0; i < n; i += 4) {
      const a = Math.min(1, Math.max(0, pm[i + 3] + amount * (pm[i + 3] - blur[i + 3])));
      for (let ch = 0; ch < 3; ch++) {
        const v = pm[i + ch] + amount * (pm[i + ch] - blur[i + ch]);
        dst[i + ch] = Math.round(Math.min(255, Math.max(0, v / Math.max(a, 1e-4))));
      }
      dst[i + 3] = Math.round(a * 255);
    }
    ctx.putImageData(out, 0, 0);
  }

  // Laplacian energy: higher means crisper edges. Used to skip already-sharp icons in batch.
  function measureSharpness(dataUrl) {
    if (!dataUrl) return Promise.resolve(0);
    return loadImage(dataUrl).then(img => {
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, w, h).data;
      let sum = 0, sq = 0, cnt = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = (y * w + x) * 4;
          if (d[i + 3] < 200) continue;
          const l = (p) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
          const lap = 4 * l(i) - l(i - 4) - l(i + 4) - l(i - w * 4) - l(i + w * 4);
          sum += lap; sq += lap * lap; cnt++;
        }
      }
      return cnt ? Math.sqrt(Math.max(0, sq / cnt - (sum / cnt) ** 2)) : 0;
    }).catch(() => 0);
  }

  async function sharpenImage(dataUrl, level = 'medium', maxScale = 1) {
    const cfg = SHARPEN_LEVELS[level] || SHARPEN_LEVELS.medium;
    if (!cfg.amount || !dataUrl) return null;
    const img = await loadImage(dataUrl);
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    applyUnsharpMask(ctx, w, h, cfg.amount * maxScale, cfg.sigma);
    return canvasPngBytes(c);
  }

  // Convert any browser-decodable image to a Safari-ready 180×180 PNG.
  async function normalizeImage(file, size = 180) {
    const level = ($('#importSharpen') || {}).value || 'medium';
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        URL.revokeObjectURL(url);
        try {
          const sw = img.naturalWidth || img.width || size;
          const sh = img.naturalHeight || img.height || size;
          let ctx = progressiveUpscale(img, size);
          // Subtle boost for high-res icons that were downscaled; full strength
          // for low-res favicons that had to be enlarged.
          const scale = SHARPEN_LEVELS[level]?.amount
            ? (Math.max(sw, sh) < size ? 1 : Math.max(sw, sh) >= size * 2 ? 0.5 : 0.75)
            : 0;
          applyUnsharpMask(ctx, size, size, (SHARPEN_LEVELS[level]?.amount || 0) * scale, SHARPEN_LEVELS[level]?.sigma || 0);
          resolve(await canvasPngBytes(ctx.canvas));
        } catch (e) { reject(e); }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`无法解码 ${file.name}（HEIC/ICO 等格式取决于当前浏览器支持），建议先转为 PNG`));
      };
      img.src = url;
    });
  }

  /* ---------------- Browser-mode storage (sql.js + JSZip + IndexedDB) ---------------- */
  const DB_NAME = 'favman-web';
  const STORE = 'workspace';

  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet() {
    try {
      const db = await idb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get('data');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch { return null; }
  }
  async function idbSet(data) {
    try {
      const db = await idb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(data, 'data');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { console.warn('IndexedDB unavailable', e); }
  }

  const SCHEMA = `CREATE TABLE IF NOT EXISTS cache_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host TEXT NOT NULL UNIQUE,
    last_request_date REAL NOT NULL,
    last_request_was_in_user_loaded_page BOOLEAN NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    icon_is_in_cache BOOLEAN NOT NULL DEFAULT 0,
    download_status_flags INTEGER NOT NULL DEFAULT 0,
    extracted_color BLOB NULL,
    transparency_analysis_result INTEGER NOT NULL DEFAULT 0,
    uuid TEXT NULL,
    last_response_status_code INTEGER NOT NULL DEFAULT 0
  );`;

  // SQLite is loaded on demand: the local native mode never needs it.
  // Inside FavmanWeb.app we use the compact WASM build (686 KB, fast);
  // when opened via file:// (or under a strict CSP) we fall back to asm.js.
  let sqlEngine = null;
  async function initSql() {
    if (state.sql) return state.sql;
    const cdn = 'https://cdn.jsdelivr.net/npm/sql.js@1.12.0/dist/';
    const localApp = isLocalOrigin && !!(await checkBridge()?.ok);
    const localCandidates = [
      { src: 'sql-wasm.js', wasm: true, locate: 'sql-wasm.wasm' },
      { src: cdn + 'sql-wasm.js', wasm: true }
    ];
    const candidates = localApp ? localCandidates : [
      ...localCandidates,
      { src: 'vendor/sql-asm.js', wasm: false },
      { src: cdn + 'sql-asm.js', wasm: false },
      { src: 'vendor/sql-wasm.js', wasm: true, locate: 'vendor/sql-wasm.wasm' }
    ];
    for (const c of candidates) {
      try {
        await loadScript(c.src);
        const opts = c.wasm ? { locateFile: () => c.locate || c.src.replace(/sql-wasm\.js$/, 'sql-wasm.wasm') } : {};
        state.sql = await window.initSqlJs(opts);
        sqlEngine = c;
        return state.sql;
      } catch (e) { console.warn('sql.js load failed:', c.src, e.message); }
    }
    throw new Error('SQLite 引擎加载失败');
  }

  const loadedScripts = new Set();
  function loadScript(src) {
    if (loadedScripts.has(src)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => { if (window.initSqlJs) { loadedScripts.add(src); resolve(); } else reject(new Error('script loaded without initSqlJs')); };
      s.onerror = () => { s.remove(); reject(new Error('script load failed')); };
      document.head.append(s);
    });
  }

  let browserReady = false;
  async function initBrowserWorkspace() {
    if (browserReady && state.db) return;
    try { await initSql(); } catch (e) { toast('浏览器模式初始化失败：' + e.message, 'error'); return; }
    state.zip = new JSZip();
    state.db = new state.sql.Database();
    state.db.run(SCHEMA);
    const saved = await idbGet();
    if (saved) {
      try {
        if (saved.db) state.db = new state.sql.Database(new Uint8Array(saved.db));
        if (saved.zip) state.zip = await JSZip.loadAsync(saved.zip);
      } catch (e) { console.warn('restore failed', e); }
    }
    await syncBrowserState();
    browserReady = true;
  }

  async function persistBrowser() {
    const dbBytes = state.db.export();
    const zipBytes = await state.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    await idbSet({ db: dbBytes, zip: zipBytes, savedAt: Date.now() });
  }

  async function syncBrowserState() {
    const rows = state.db.exec('SELECT host, transparency_analysis_result, icon_is_in_cache FROM cache_settings ORDER BY id DESC');
    const list = [];
    if (rows.length) {
      for (const r of rows[0].values) {
        const host = r[0], transparency = r[1] ?? 0, cached = !!r[2];
        let icon = null;
        const f = state.zip.file('Images/' + iconName(host));
        if (f) icon = bytesToDataUrl(await f.async('uint8array'));
        list.push({ host, transparency, iconIsInCache: cached, icon });
      }
    }
    state.sites = list;
    render();
  }

  function browserUpsertSite(host, transparency = 2) {
    const now = Date.now() / 1000 - 978307200;
    state.db.run(
      'INSERT OR IGNORE INTO cache_settings (host,last_request_date,request_count,icon_is_in_cache,download_status_flags,transparency_analysis_result,last_response_status_code) VALUES (?,?,1,0,1,?,200)',
      [host, now, transparency]);
  }

  async function browserSetIcon(host, bytes) {
    browserUpsertSite(host);
    state.zip.file('Images/' + iconName(host), bytes);
    state.db.run('UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ?', [host]);
    await persistBrowser();
    await syncBrowserState();
  }

  function browserSetStyle(host, value) {
    browserUpsertSite(host, value);
    state.db.run('UPDATE cache_settings SET transparency_analysis_result = ? WHERE host = ?', [value, host]);
  }

  function browserDeleteSite(host) {
    state.db.run('DELETE FROM cache_settings WHERE host = ?', [host]);
    state.zip.remove('Images/' + iconName(host));
  }

  function browserClean() {
    state.db.run('DELETE FROM cache_settings WHERE icon_is_in_cache = 0 OR icon_is_in_cache IS NULL');
    const keep = new Set((state.db.exec('SELECT host FROM cache_settings')[0]?.values || []).map(r => iconName(r[0])));
    for (const path of Object.keys(state.zip.files)) {
      const m = path.match(/^Images\/(.+\.png)$/);
      if (m && !keep.has(m[1])) state.zip.remove(path);
    }
  }

  /* ---------------- Adaptive perfect icon ----------------
   * Safari's favourites tile uses a rounded squircle with a glass/transparent
   * background. Many "Apple Touch Icon" PNGs are full-bleed squares with opaque
   * 90° corners, so the square corners poke out of the tile. Here we detect
   * those opaque square corners and rebuild a 180×180 icon with:
   *   - macOS continuous-corner ("squircle") / rounded / circular alpha mask
   *   - dominant edge colour as the tile background
   *   - the original artwork centred with a subtle scale to keep proportions
   *   - transparent corners so Safari's tile never shows sharp edges
   */
  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  function sampleEdgeColor(ctx, w, h) {
    // Sample the four corners + edge midpoints; pick the dominant colour.
    const pts = [
      [2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3],
      [w >> 1, 2], [w >> 1, h - 3], [2, h >> 1], [w - 3, h >> 1],
      [Math.round(w * .12), 2], [Math.round(w * .88), 2]
    ];
    const counts = new Map();
    for (const [x, y] of pts) {
      const d = ctx.getImageData(x, y, 1, 1).data;
      if (d[3] < 128) continue;
      const key = (d[0] >> 4) + ',' + (d[1] >> 4) + ',' + (d[2] >> 4);
      const c = counts.get(key) || { r: 0, g: 0, b: 0, n: 0 };
      c.r += d[0]; c.g += d[1]; c.b += d[2]; c.n++;
      counts.set(key, c);
    }
    let best = null;
    for (const c of counts.values()) if (!best || c.n > best.n) best = c;
    return best ? [Math.round(best.r / best.n), Math.round(best.g / best.n), Math.round(best.b / best.n)] : [242, 242, 242];
  }

  function cornerOpacity(ctx, w, h) {
    const pts = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
    let opaque = 0;
    for (const [x, y] of pts) if (ctx.getImageData(x, y, 1, 1).data[3] > 180) opaque++;
    return opaque;
  }

  // Continuous-corner superellipse path (Apple-style squircle)
  function squirclePath(ctx, cx, cy, r, n = 4.6) {
    const steps = 240;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const x = cx + r * Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n);
      const y = cy + r * Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function maskPath(ctx, shape, size) {
    const c = size / 2;
    if (shape === 'circle') {
      ctx.beginPath(); ctx.arc(c, c, c, 0, Math.PI * 2); ctx.closePath();
    } else if (shape === 'rounded') {
      const r = size * 0.2237;
      ctx.beginPath();
      ctx.moveTo(r, 0); ctx.arcTo(size, 0, size, size, r);
      ctx.arcTo(size, size, 0, size, r); ctx.arcTo(0, size, 0, 0, r);
      ctx.arcTo(0, 0, size, 0, r); ctx.closePath();
    } else {
      squirclePath(ctx, c, c, c, 4.6);
    }
  }

  async function buildPerfectIcon(dataUrl, shape = 'squircle', padding = 0) {
    if (!dataUrl) return null;
    const img = await loadImage(dataUrl);
    const N = 180;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const ctx = c.getContext('2d');

    // 1. Fill the desired silhouette with the icon's dominant background colour
    const probe = document.createElement('canvas');
    probe.width = img.naturalWidth || img.width;
    probe.height = img.naturalHeight || img.height;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.drawImage(img, 0, 0, probe.width, probe.height);
    const bg = sampleEdgeColor(pctx, probe.width, probe.height);
    ctx.save();
    maskPath(ctx, shape, N);
    ctx.clip();
    ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    ctx.fillRect(0, 0, N, N);

    // 2. Draw the original artwork with a slight scale so it fills the rounded
    //    shape comfortably ( corners are clipped away by the mask )
    const pad = Number(padding || 0);
    const inset = N * pad;
    const drawSize = N - inset * 2;
    ctx.drawImage(img, inset, inset, drawSize, drawSize);
    ctx.restore();

    // 3. Apply antialiased alpha mask so the PNG corners are genuinely transparent
    const out = document.createElement('canvas');
    out.width = out.height = N;
    const octx = out.getContext('2d');
    octx.drawImage(c, 0, 0);
    octx.globalCompositeOperation = 'destination-in';
    octx.fillStyle = '#fff';
    maskPath(octx, shape, N);
    octx.fill();
    return new Promise(res => out.toBlob(b => b.arrayBuffer().then(ab => res(new Uint8Array(ab))), 'image/png'));
  }

  function diagnoseIcon(dataUrl) {
    if (!dataUrl) return { status: 'empty', corners: 0 };
    return loadImage(dataUrl).then(img => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const corners = cornerOpacity(ctx, c.width, c.height);
      return { status: corners >= 3 ? 'square' : 'rounded', corners };
    }).catch(() => ({ status: 'empty', corners: 0 }));
  }

  /* ---------------- Demo data ---------------- */
  const DEMO = [
    ['github.com', 1, '#24292f', 'GH'],
    ['apple.com', 1, '#1d1d1f', ''],
    ['www.baidu.com', 1, '#2932e1', '百'],
    ['www.zhihu.com', 3, '#0084ff', '知'],
    ['bilibili.com', 1, '#fb7299', 'B'],
    ['developer.apple.com', 1, '#3b82f6', 'D'],
    ['news.ycombinator.com', 3, '#ff6600', 'Y'],
    ['www.reddit.com', 3, '#ff4500', 'r'],
    ['openai.com', 1, '#10a37f', 'AI'],
    ['cloudflare.com', 3, '#f38020', '☁']
  ];

  function makeDemoIcon(bg, text) {
    const c = document.createElement('canvas');
    c.width = c.height = 180;
    const ctx = c.getContext('2d');
    if (text) {
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(0, 0, 180, 180, 40);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 78px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 90, 94);
    } else {
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(90, 90, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 54px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('', 90, 90);
    }
    return new Promise(res => c.toBlob(b => b.arrayBuffer().then(ab => res(new Uint8Array(ab))), 'image/png'));
  }

  async function loadDemo() {
    state.source = 'cache';
    for (const [host, style, color, text] of DEMO) {
      const bytes = await makeDemoIcon(color, text);
      browserUpsertSite(host, style);
      state.zip.file('Images/' + iconName(host), bytes);
      state.db.run('UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ?', [host]);
    }
    await persistBrowser();
    await syncBrowserState();
    toast('已载入演示数据，可拖入图片体验', 'success');
  }

  /* ---------------- Local bridge mode ---------------- */
  const bridgeOrigin = () => 'http://127.0.0.1:' + state.bridgePort;

  async function bridgeGet(path) {
    const r = await fetch(bridgeOrigin() + path + (path.includes('?') ? '&' : '?') + 'preview=' + (state.preview ? '1' : '0'));
    return r.json();
  }
  async function bridgePost(path, payload) {
    const r = await fetch(bridgeOrigin() + path + '?preview=' + (state.preview ? '1' : '0'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return r.json();
  }

  async function checkBridge() {
    try {
      const r = await fetch(bridgeOrigin() + '/api/status?preview=' + (state.preview ? '1' : '0'), { signal: AbortSignal.timeout(1200) });
      return await r.json();
    } catch { return null; }
  }

  async function bridgeCommand(cmd) {
    if (cmd !== 'start') return { ok: false };
    const ports = [8765];
    if (isLocalOrigin && state.bridgePort !== 8765) ports.unshift(state.bridgePort);
    for (const port of ports) {
      try {
        const r = await fetch('http://127.0.0.1:' + port + '/api/__bridge_start__', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
          signal: AbortSignal.timeout(300)
        });
        const j = await r.json();
        if (j.ok) { state.bridgePort = port; return j; }
      } catch {}
    }
    return { ok: false };
  }

  function showGrantDialog() {
    modal('需要授权访问 Safari 文件夹', `
      <p>macOS 隐私保护阻止了本应用读取 Safari 的收藏夹与图标缓存（与原版 Favman 首次运行相同）。</p>
      <p>点击下方「授权访问」，在弹出的访达窗口中选择 <code>~/Library/Safari</code> 文件夹并点「授权」即可。授权只需一次。</p>
      <p style="font-size:11.5px;color:#86868b">也可手动前往「系统设置 → 隐私与安全性 → 完全磁盘访问权限」勾选 Favman Web。</p>`,
      [{ label: state.mode === 'local' ? '先看全部缓存' : '使用浏览器模式', onClick: async () => {
          if (state.mode === 'local') {
            state.source = 'cache';
            render();
            await loadSites();
            render();
          }
        } }, {
        label: '授权访问', cls: 'primary', onClick: async () => {
          const g = await bridgePost('/api/grant', {});
          if (g.ok) { toast('授权成功，正在读取 Safari 收藏夹…', 'success'); connectLocal(); }
          else toast('未获得授权：' + (g.error || '已取消'), 'error');
        }
      }]);
  }

  async function loadSites() {
    if (state.mode !== 'local') return;
    const endpoint = state.source === 'bookmarks' ? '/api/bookmarks' : '/api/sites';
    const res = await bridgeGet(endpoint);
    if (res.ok) {
      const prev = new Map(state.sites.map(s => [s.host, s]));
      state.sites = res.sites.map(s => ({ ...(prev.get(s.host) || {}), ...s }));
      if (!state.sites.find(s => s.host === state.selected)) state.selected = state.sites[0]?.host || null;
    }
    return res;
  }

  async function connectLocal() {
    let status = await checkBridge();
    if (!status || !status.ok) {
      const started = await bridgeCommand('start');
      if (started.ok) {
        for (let i = 0; i < 20; i++) {
          await new Promise(r => setTimeout(r, 250));
          status = await checkBridge();
          if (status?.ok) break;
        }
      }
    }
    if (!status || !status.ok) {
      if (window.__FAVMAN_STANDALONE__) {
        modal('请双击打开 FavmanWeb.app', `
          <p>你当前是以 <code>file://</code> 方式直接打开单文件 HTML，浏览器安全策略不允许连接本地桥接服务。</p>
          <p>请回到访达，<b>双击打开 <code>FavmanWeb.app</code></b>：它会自动启动本机服务并打开 <code>http://127.0.0.1:8765/</code>，连接真实 Safari 图标缓存。</p>
          <p>若想继续在此页面操作，可使用浏览器模式，编辑完成后点击「导出备份」得到可直接覆盖 Safari 目录的 ZIP。</p>
        `, [{ label: '取消' }, { label: '使用浏览器模式', cls: 'primary', onClick: () => toast('当前为浏览器模式') }]);
      } else {
        const dir = location.pathname.replace(/\/index\.html$/, '/');
        modal('需要启动本地桥接服务', `
          <p>浏览器无法直接读写 <code>~/Library/Safari/Touch Icons Cache</code>。请在「终端」中运行项目自带的桥接脚本：</p>
          <p><code>node "${dir}bridge/favman-bridge.js"</code><br>或 <code>python3 "${dir}bridge/favman-bridge.py"</code></p>
          <p>或在访达中双击 <code>start.command</code>，然后打开 <code>http://127.0.0.1:8765/</code>。<br>桥接服务仅监听本机 127.0.0.1，不联网、不收集数据。</p>
          <details><summary>没有 Python？使用浏览器模式导出</summary><p style="margin-top:8px">在浏览器模式编辑完成后点击「导出备份」，可得到完整的 Safari 缓存 ZIP，解压覆盖 <code>~/Library/Safari/Touch Icons Cache</code> 并重启 Safari 即可生效。</p></details>
        `, [{ label: '取消' }, { label: '使用浏览器模式', cls: 'primary', onClick: () => toast('当前为浏览器模式') }]);
      }
      return;
    }
    const init = await bridgePost('/api/init', {});
    if (!init.ok) {
      if (init.needGrant) return showGrantDialog();
      toast(init.error || '无法初始化缓存目录', 'error');
      return;
    }
    const endpoint = state.source === 'bookmarks' ? '/api/bookmarks' : '/api/sites';
    let res = await bridgeGet(endpoint);
    if (!res.ok && !res.needGrant) {
      // Try initialising the cache table once before reporting an error
      await bridgePost('/api/init', {});
      res = await bridgeGet(endpoint);
    }
    if (!res.ok && res.needGrant) { showGrantDialog(); return; }
    if (!res.ok) {
      modal('Table not ready', `<p>${res.hint || 'Safari 缓存数据库尚不可用。'}</p>
        <p>详细原因：<code>${(res.error || '未知').replace(/</g, '&lt;')}</code></p>
        <p>请完全退出 Safari，再重新打开并停留在起始页 <code>topsites://</code>，稍等几秒后点击「重试」；若仍失败，可尝试「重启 Safari」。</p>`,
        [{ label: '取消' }, {
          label: '重启 Safari', onClick: async () => {
            await bridgePost('/api/restart-safari', {});
            setTimeout(connectLocal, 2000);
          }
        }, { label: '重试', cls: 'primary', onClick: connectLocal }]);
      return;
    }
    state.mode = 'local';
    state.localReady = true;
    startHeartbeat();
    const prev = new Map(state.sites.map(s => [s.host, s]));
    state.sites = res.sites.map(s => ({ ...(prev.get(s.host) || {}), ...s }));
    if (!state.sites.find(s => s.host === state.selected)) state.selected = state.sites[0]?.host || null;
    render();
    toast(state.source === 'bookmarks' ? '已读取 Safari 收藏夹网页' : '已连接到本地 Safari 图标缓存', 'success');
  }

  let heartbeatStarted = false;
  function startHeartbeat() {
    if (heartbeatStarted || !isLocalOrigin) return;
    heartbeatStarted = true;
    const ping = () => {
      if (state.mode === 'local') fetch(bridgeOrigin() + '/api/ping', { cache: 'no-store' }).catch(() => {});
    };
    ping();
    setInterval(ping, 1500);
    const bye = () => {
      if (state.mode !== 'local') return;
      const url = bridgeOrigin() + '/api/bye?preview=' + (state.preview ? '1' : '0');
      try { navigator.sendBeacon(url, 'bye'); } catch {}
      try { fetch(url, { method: 'GET', keepalive: true }).catch(() => {}); } catch {}
      // Safari sometimes drops unload beacons; the 75s heartbeat timeout is the fallback.
    };
    window.addEventListener('pagehide', bye);
    window.addEventListener('beforeunload', bye);
  }

  function disconnectLocal() {
    state.mode = 'browser';
    state.localReady = false;
    render();
    (async () => { await initBrowserWorkspace(); await syncBrowserState(); })();
    toast('已切换回浏览器模式');
  }

  /* ---------------- Core actions ---------------- */
  async function applyIcon(host, bytes, silent = false) {
    if (!isPng(bytes)) { toast('图标内容无效，请换一张图片', 'error'); return; }
    const [w, h] = pngDimensions(bytes);
    if (w < 64 || h < 64 || w > 1024 || h > 1024) {
      toast(`图标尺寸 ${w}×${h} 不在 64–1024px 范围内（推荐 180×180）`, 'error');
      return;
    }
    const url = bytesToDataUrl(bytes);
    if (state.mode === 'local') {
      const b64 = url.split(',')[1];
      const r = await bridgePost('/api/icon', { host, png: b64 });
      if (!r.ok) { toast(r.error || '写入失败', 'error'); return; }
    } else {
      await browserSetIcon(host, bytes);
    }
    const s = state.sites.find(x => x.host === host);
    if (s) { s.icon = url; s.iconIsInCache = true; }
    render();
    if (!silent) toast(`已更新 ${domainLabel(host)} 的图标 (${w}×${h})`, 'success');
  }

  async function handleFiles(files, hostOverride) {
    const filesArr = Array.from(files);
    if (!filesArr.length) return;
    if (hostOverride && filesArr.length > 1) {
      // Multi-drop with a selected site: apply first to it, rest by filename matching
      await applyDroppedFiles(filesArr);
      return;
    }
    const target = hostOverride || state.selected;
    if (!target) { toast('请先在左侧选择一个站点', 'error'); return; }
    for (const f of filesArr) {
      if (!isImageFile(f)) {
        toast(`${f.name} 不是图片文件，已跳过`, 'error');
        continue;
      }
      try {
        const bytes = await normalizeImage(f, 180);
        await applyIcon(target, bytes);
      } catch (e) { toast(e.message, 'error'); }
    }
  }

  async function applyDroppedFiles(filesArr) {
    const images = filesArr.filter(isImageFile);
    if (!images.length) { toast('请拖入图片文件（PNG / JPG / WebP / SVG / ICO 等）', 'error'); return; }
    const hosts = state.sites.map(s => s.host);
    const titles = new Map(state.sites.map(s => [s.host, (s.title || '').toLowerCase()]));
    let matched = 0;
    for (const f of images) {
      const base = f.name.replace(IMAGE_EXTS, '').toLowerCase();
      let host = hosts.find(h => h.toLowerCase() === base || h.toLowerCase().endsWith('.' + base) ||
        domainLabel(h).toLowerCase() === base || titles.get(h) === base);
      if (!host && matched === 0 && images.length === 1) host = state.selected;
      if (!host) continue;
      try { await applyIcon(host, await normalizeImage(f, 180)); matched++; } catch (e) { toast(e.message, 'error'); }
    }
    if (!matched) toast('未能按文件名匹配站点，请先选中站点再拖入', 'error');
    else toast(`已批量更新 ${matched} 个图标`, 'success');
  }

  async function setStyle(host, value, silent = false) {
    if (state.mode === 'local') {
      const r = await bridgePost('/api/style', { host, transparency: value });
      if (!r.ok) { toast(r.error || '更新风格失败', 'error'); return; }
    } else {
      browserSetStyle(host, value);
      await persistBrowser();
    }
    const s = state.sites.find(x => x.host === host);
    if (s) s.transparency = value;
    render();
    if (!silent) toast('图标风格已更新：' + STYLES[value]);
  }

  async function deleteSelected() {
    const host = state.selected;
    if (!host) return;
    if (state.source === 'bookmarks' && state.mode === 'local') {
      toast('收藏夹来自 Safari 书签，请在 Safari 中删除；此处仅管理图标', 'error');
      return;
    }
    if (state.mode === 'local') {
      const r = await bridgePost('/api/delete-site', { host });
      if (!r.ok) { toast(r.error || '删除失败', 'error'); return; }
    } else {
      browserDeleteSite(host);
      await persistBrowser();
      await syncBrowserState();
    }
    state.sites = state.sites.filter(s => s.host !== host);
    state.selected = state.sites[0]?.host || null;
    render();
    toast('已删除站点 ' + host);
  }

  async function cleanList() {
    if (state.source === 'bookmarks' && state.mode === 'local') {
      toast('当前只显示收藏夹，本身没有残留；切换到「全部缓存」可清理历史记录', 'success');
      return;
    }
    modal('清理站点列表', '<p>将移除 Safari 缓存中没有可用图标的残留记录，以及 <code>Images/</code> 中的孤立 PNG 文件。自定义图标会保留。</p>',
      [{ label: '取消' }, {
        label: '清理', cls: 'primary', onClick: async () => {
          if (state.mode === 'local') {
            const r = await bridgePost('/api/clean', {});
            if (!r.ok) { toast(r.error || '清理失败', 'error'); return; }
            await loadSites();
          } else {
            browserClean();
            await persistBrowser();
            await syncBrowserState();
          }
          if (!state.sites.find(s => s.host === state.selected)) state.selected = state.sites[0]?.host || null;
          render();
          toast('站点列表已清理', 'success');
        }
      }]);
  }

  async function resetDefault() {
    modal('恢复默认图标', state.mode === 'local'
      ? '<p>将删除整个 <code>Touch Icons Cache</code> 文件夹并重启 Safari，所有自定义图标会恢复为默认，缓存文件夹将自动解锁。</p><p>建议先点击「导出备份」保存当前方案。</p>'
      : '<p>将清空浏览器模式中所有自定义图标与站点记录，回到初始状态。</p>',
      [{ label: '取消' }, {
        label: '确认恢复', cls: 'danger-ghost', onClick: async () => {
          if (state.mode === 'local') {
            const r = await bridgePost('/api/reset', {});
            if (!r.ok) { toast(r.error || '恢复失败', 'error'); return; }
            toast('已恢复默认图标，Safari 正在重启', 'success');
            setTimeout(connectLocal, 1800);
          } else {
            state.db = new state.sql.Database();
            state.db.run(SCHEMA);
            state.zip = new JSZip();
            await persistBrowser();
            state.sites = [];
            state.selected = null;
            render();
            toast('已清除所有缓存图标', 'success');
          }
        }
      }]);
  }

  async function applyChanges() {
    if (state.mode === 'local') {
      const r = await bridgePost('/api/restart-safari', {});
      if (r.ok) toast('Safari 已重启，新图标生效', 'success');
      else toast(r.error || '重启失败', 'error');
    } else {
      modal('应用更改到 Safari', `
        <p>浏览器模式无法直接写入 Safari 目录。请导出缓存包并覆盖到本机：</p>
        <ol><li>点击「导出备份」下载 <code>Touch Icons Cache.zip</code></li>
        <li>退出 Safari</li>
        <li>解压并覆盖 <code>~/Library/Safari/Touch Icons Cache/</code></li>
        <li>重新打开 Safari（起始页）</li></ol>
        <p>或者运行本地桥接脚本，直接一键连接真实缓存。</p>`,
        [{ label: '知道了' }, { label: '立即导出', cls: 'primary', onClick: exportBackup }]);
    }
  }

  async function addSite() {
    modal('添加站点', '<p>输入站点主机名（例如 <code>www.example.com</code>），然后拖入任意图片图标。</p><input id="newHost" style="width:100%;padding:9px 11px;border:1px solid #d2d2d7;border-radius:8px;outline:none" placeholder="example.com" autocomplete="off">',
      [{ label: '取消' }, {
        label: '添加', cls: 'primary', onClick: async () => {
          let host = ($('#newHost')?.value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
          if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) { toast('请输入有效的主机名', 'error'); return; }
          if (state.sites.some(s => s.host === host)) { toast('该站点已存在', 'error'); return; }
          if (state.mode === 'local') {
            const now = Date.now() / 1000 - 978307200;
            const r = await bridgePost('/api/init', {});
            if (!r.ok) return;
            // Insert via export/import endpoint to avoid arbitrary SQL over HTTP
            const ri = await bridgePost('/api/import', { sites: [{ host, transparency: 2 }] });
            if (!ri.ok) { toast(ri.error || '添加失败', 'error'); return; }
          } else {
            browserUpsertSite(host, 2);
            await persistBrowser();
          }
          state.sites.unshift({ host, transparency: 2, iconIsInCache: false, icon: null });
          state.selected = host;
          render();
          toast('已添加 ' + host, 'success');
        }
      }]);
    setTimeout(() => $('#newHost')?.focus(), 50);
  }

  async function exportBackup() {
    if (state.mode === 'browser') {
      // Produce a genuine drop-in Safari Touch Icons Cache zip
      const zip = new JSZip();
      const root = zip.folder('Touch Icons Cache');
      root.file('TouchIconCacheSettings.db', state.db.export());
      const imgs = root.folder('Images');
      for (const path of Object.keys(state.zip.files)) {
        const file = state.zip.files[path];
        if (!file.dir && path.startsWith('Images/')) {
          imgs.file(path.slice(7), await file.async('uint8array'));
        }
      }
      zip.file('README.txt', 'Favman Web 备份 / Safari Touch Icons Cache\n\n退出 Safari 后，将「Touch Icons Cache」文件夹复制到：\n~/Library/Safari/\n然后重新打开 Safari 起始页即可生效。\n');
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      download(blob, 'Touch Icons Cache.zip');
      toast('已导出 Safari 缓存包', 'success');
    } else {
      const res = await bridgeGet('/api/export');
      download(new Blob([JSON.stringify({ app: 'FavmanWeb', version: 1, sites: res.sites }, null, 2)], { type: 'application/json' }), 'favman-icons.json');
      toast('已导出 JSON 备份', 'success');
    }
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importBackup(file) {
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const data = JSON.parse(await file.text());
        if (!Array.isArray(data.sites)) throw new Error('备份格式无效');
        if (state.mode === 'local') {
          const r = await bridgePost('/api/import', { sites: data.sites });
          if (!r.ok) throw new Error(r.error);
        } else {
          for (const s of data.sites) {
            browserUpsertSite(s.host, s.transparency || 0);
            if (s.icon) {
              const bytes = dataUrlToBytes(s.icon);
              if (isPng(bytes)) state.zip.file('Images/' + iconName(s.host), bytes);
            }
          }
          await persistBrowser();
        }
      } else {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        let dbFile = zip.file('Touch Icons Cache/TouchIconCacheSettings.db') || zip.file('TouchIconCacheSettings.db');
        if (!dbFile) throw new Error('ZIP 中没有 TouchIconCacheSettings.db');
        const dbBytes = await dbFile.async('uint8array');
        if (state.mode === 'local') {
          // convert zip to JSON payload for the bridge
          const rows = new state.sql.Database(dbBytes).exec('SELECT host, transparency_analysis_result FROM cache_settings')[0]?.values || [];
          const sites = [];
          for (const [host, transparency] of rows) {
            const img = zip.file('Touch Icons Cache/Images/' + iconName(host)) || zip.file('Images/' + iconName(host));
            sites.push({ host, transparency, icon: img ? bytesToDataUrl(await img.async('uint8array')) : null });
          }
          const r = await bridgePost('/api/import', { sites });
          if (!r.ok) throw new Error(r.error);
        } else {
          state.db = new state.sql.Database(dbBytes);
          state.zip = new JSZip();
          for (const path of Object.keys(zip.files)) {
            const m = path.match(/(?:^|\/)Images\/(.+\.png)$/);
            if (m && !zip.files[path].dir) state.zip.file('Images/' + m[1], await zip.files[path].async('uint8array'));
          }
          await persistBrowser();
        }
      }
      if (state.mode === 'local') {
        await loadSites();
      } else {
        await syncBrowserState();
      }
      render();
      toast('备份已导入', 'success');
    } catch (e) { toast('导入失败：' + e.message, 'error'); }
  }

  async function fetchFavicon(host) {
    const sources = [
      'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(host) + '&sz=180',
      'https://' + host + '/apple-touch-icon.png',
      'https://' + host + '/apple-touch-icon-precomposed.png',
      'https://' + host + '/favicon.ico'
    ];
    toast('正在获取 ' + host + ' 的图标…');
    for (const src of sources) {
      try {
        const r = await fetch(src, { mode: 'cors', signal: AbortSignal.timeout(5000) });
        if (!r.ok) continue;
        const blob = await r.blob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = bytesToDataUrl(bytes, blob.type || 'image/png');
        const png = await normalizeImage(new File([bytes], host + '.png', { type: blob.type || 'image/png' }), 180);
        await applyIcon(host, png);
        return;
      } catch { /* try next source */ }
    }
    toast('自动获取失败（站点可能阻止跨域），请手动拖入图片', 'error');
  }

  /* ---------------- Perfect icon UI ---------------- */
  let perfectPreviewUrl = null;
  async function renderPerfect() {
    const s = state.sites.find(x => x.host === state.selected);
    if (!s) return;
    const diag = await diagnoseIcon(s.icon);
    const status = $('#perfectStatus');
    const report = $('#perfectReport');
    const before = $('#cmpBefore');
    const after = $('#cmpAfter');
    before.innerHTML = s.icon ? `<img src="${s.icon}" alt="">` : '<span style="color:#b0b0b6;font-size:11px">无图标</span>';
    const shape = $('#perfectShape').value, padding = $('#perfectPadding').value;
    const bytes = await buildPerfectIcon(s.icon, shape, padding);
    if (perfectPreviewUrl) URL.revokeObjectURL(perfectPreviewUrl);
    if (bytes) {
      perfectPreviewUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      after.innerHTML = `<img src="${perfectPreviewUrl}" alt="">`;
    } else after.innerHTML = '<span style="color:#b0b0b6;font-size:11px">无图标</span>';
    if (diag.status === 'square') {
      status.innerHTML = '<span class="warn">检测到直角满幅图标，圆角会被 Safari 识别成矩形</span>';
      report.innerHTML = '四角均为不透明（' + diag.corners + '/4），建议点击「一键适配此图标」生成透明圆角版本，并设置风格为「透明 · 大」。';
    } else if (diag.status === 'empty') {
      status.textContent = '当前站点没有图标';
      report.textContent = '先拖入任意图片图标，再使用自适应功能。';
    } else {
      status.innerHTML = '<b>当前图标四角已透明，适配良好</b>';
      report.textContent = '仍可使用下方形状/留白重新生成统一风格图标。';
    }
  }

  async function applyPerfectOne(host, silent = false) {
    const s = state.sites.find(x => x.host === host);
    if (!s?.icon) return false;
    const shape = $('#perfectShape').value, padding = $('#perfectPadding').value;
    const bytes = await buildPerfectIcon(s.icon, shape, padding);
    if (!bytes) return false;
    await applyIcon(host, bytes, silent);
    if (Number(s.transparency) !== 1) await setStyle(host, 1, true);
    return true;
  }

  async function applyPerfectAll() {
    const targets = [];
    for (const s of state.sites) {
      if (!s.icon) continue;
      const d = await diagnoseIcon(s.icon);
      if (d.status === 'square') targets.push(s.host);
    }
    if (!targets.length) { toast('没有需要适配的直角图标', 'success'); return; }
    modal('一键适配全部直角图标', `<p>检测到 <b>${targets.length}</b> 个四角不透明的满幅图标（如京东等），在 Safari 起始页会显示为矩形。</p>
      <p>将把它们重制为 180×180 透明圆角图标，并统一设为「透明 · 大」风格。原图标会先自动备份为 JSON，可随时导入恢复。</p>`,
      [{ label: '取消' }, {
        label: `适配 ${targets.length} 个图标`, cls: 'primary', onClick: async () => {
          try { await exportBackup(); } catch {}
          let done = 0;
          for (const host of targets) {
            try { if (await applyPerfectOne(host, true)) done++; } catch (e) { console.warn(host, e); }
          }
          render();
          toast(`已适配 ${done} 个图标，点击「应用更改」重启 Safari 查看效果`, 'success');
        }
      }]);
  }

  /* ---------------- Clarity UI ---------------- */
  let clarityPreviewUrl = null;
  async function renderClarity() {
    const s = state.sites.find(x => x.host === state.selected);
    if (!s) return;
    const before = $('#clarityBefore'), after = $('#clarityAfter'), report = $('#clarityReport');
    before.innerHTML = s.icon ? `<img src="${s.icon}" alt="">` : '<span style="color:#b0b0b6;font-size:11px">无图标</span>';
    const level = $('#clarityLevel').value;
    const bytes = await sharpenImage(s.icon, level);
    if (clarityPreviewUrl) URL.revokeObjectURL(clarityPreviewUrl);
    if (bytes) {
      clarityPreviewUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      after.innerHTML = `<img src="${clarityPreviewUrl}" alt="">`;
    } else after.innerHTML = before.innerHTML;

    if (!s.icon) {
      report.textContent = '当前站点没有图标，先拖入图片后再增强清晰度。';
      return;
    }
    const dim = await loadImage(s.icon).then(img => [img.naturalWidth || img.width, img.naturalHeight || img.height]).catch(() => [0, 0]);
    const sharpness = await measureSharpness(s.icon);
    const detail = `${dim[0]}×${dim[1]} · 边缘锐度 ${sharpness.toFixed(1)}`;
    if (level === 'off') {
      report.textContent = `清晰度增强已关闭（${detail}）。在「替换图标」中选择强度可作用于新导入的图片。`;
    } else if (Math.max(dim[0], dim[1]) < 180) {
      report.innerHTML = `<span class="warn">原图仅 ${dim[0]}×${dim[1]}，放大后会发糊</span>；建议选择「中」或「强」增强，并尽量使用 ≥180px 的源图。`;
    } else {
      report.innerHTML = `当前图标 ${detail}。${sharpness < 12 ? '边缘偏柔和，建议增强清晰度。' : '边缘已较锐利，按需选择强度即可。'}`;
    }
  }

  async function applyClarityOne(host, silent = false) {
    const s = state.sites.find(x => x.host === host);
    if (!s?.icon) return false;
    const level = $('#clarityLevel').value;
    const bytes = await sharpenImage(s.icon, level);
    if (!bytes) return false;
    await applyIcon(host, bytes, silent);
    return true;
  }

  async function applyClarityAll() {
    const level = $('#clarityLevel').value;
    if (level === 'off') { toast('请先在「清晰度增强」中选择强度', 'error'); return; }
    const targets = [];
    for (const s of state.sites) {
      if (!s.icon) continue;
      const dim = await loadImage(s.icon).then(img => Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height)).catch(() => 180);
      if (dim < 180) targets.push(s.host);
      else if (await measureSharpness(s.icon) < 12) targets.push(s.host);
    }
    if (!targets.length) { toast('所有图标都已足够清晰，无需增强', 'success'); return; }
    modal('一键增强全部图标清晰度', `<p>检测到 <b>${targets.length}</b> 个偏小或边缘柔和的图标（分辨率低于 180px 或锐度 &lt; 12）。</p>
      <p>将以「${$('#clarityLevel').selectedOptions[0].textContent}」强度进行 USM 锐化并输出 180×180 PNG。原本清晰的图标会自动跳过；操作前会先自动导出 JSON 备份。</p>`,
      [{ label: '取消' }, {
        label: `增强 ${targets.length} 个图标`, cls: 'primary', onClick: async () => {
          try { await exportBackup(); } catch {}
          let done = 0;
          for (const host of targets) {
            try { if (await applyClarityOne(host, true)) done++; } catch (e) { console.warn(host, e); }
          }
          render();
          toast(`已增强 ${done} 个图标，点击「应用更改」重启 Safari 查看效果`, 'success');
        }
      }]);
  }

  /* ---------------- Rendering ---------------- */
  function render() {
    const badge = $('#modeBadge');
    badge.textContent = state.mode === 'local' ? (state.preview ? '本地 · TP' : '本地 · Safari') : '浏览器模式';
    badge.classList.toggle('local', state.mode === 'local');
    $('#connectLabel').textContent = state.mode === 'local' ? '已连接本地 Safari' : '连接本地 Safari';
    $('.text-btn .dot').classList.toggle('on', state.mode === 'local');
    $('#btnConnect').title = state.mode === 'local' ? '点击断开并返回浏览器模式' : '连接本地 Safari Touch Icons Cache';

    $$('.src').forEach(b => b.classList.toggle('active', b.dataset.source === state.source));
    const q = state.search.trim().toLowerCase();
    const filtered = q ? state.sites.filter(s =>
      s.host.toLowerCase().includes(q) || (s.title || '').toLowerCase().includes(q)) : state.sites;
    $('#siteCount').textContent = state.sites.length;

    const list = $('#siteList');
    list.innerHTML = '';
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'site-empty';
      empty.innerHTML = state.sites.length ? '没有匹配的站点' : '站点列表为空<br>点击上方 + 添加站点，或连接本地 Safari';
      list.append(empty);
    }
    for (const s of filtered) {
      const btn = document.createElement('button');
      btn.className = 'site-item' + (s.host === state.selected ? ' active' : '');
      btn.dataset.host = s.host;
      const label = s.title || domainLabel(s.host);
      btn.innerHTML = `<div class="site-thumb">${s.icon ? `<img src="${s.icon}" alt="">` : `<span class="ph">${label[0] || '?'}</span>`}</div>
        <span class="site-text"><span class="site-label">${label}</span>${state.source === 'bookmarks' ? `<span class="site-host">${s.host}</span>` : ''}</span>
        ${s.icon ? '<span class="site-flag"></span>' : ''}`;
      btn.onclick = () => { state.selected = s.host; render(); };
      list.append(btn);
    }

    const sel = state.sites.find(s => s.host === state.selected);
    $('#welcome').hidden = !!sel;
    $('#detail').hidden = !sel;
    $('#topbarTitle').textContent = sel ? domainLabel(sel.host) + ' — 图标设置' : 'Safari 起始页图标';
    if (!sel) return;

    $('#detailName').textContent = sel.title || domainLabel(sel.host);
    $('#detailHost').textContent = sel.host + (sel.url ? '  ·  ' + sel.url : '');
    $('#detailMd5').textContent = md5(sel.host) + '.png';
    const status = $('#detailStatus');
    status.textContent = sel.icon ? '已自定义' : '默认图标';
    status.classList.toggle('custom', !!sel.icon);

    const tile = $('#safariTile');
    const img = $('#previewIcon');
    tile.className = 'safari-tile style-' + sel.transparency + (sel.icon ? ' has-icon' : '');
    if (sel.icon) img.src = sel.icon;
    else img.removeAttribute('src');
    $('#previewCaption').textContent = 'Safari 起始页预览 · ' + STYLES[sel.transparency];
    $$('.style-opt').forEach(b => b.classList.toggle('active', Number(b.dataset.style) === sel.transparency));
    $('#dropHint').textContent = sel.icon ? '当前已有自定义图标，拖入新图片可替换' : '支持任意常见图片格式；也可直接拖到左侧站点批量匹配';
    renderPerfect();
    renderClarity();
  }

  function showHelp() {
    modal('使用帮助', `
      <p><b>数据源</b>：默认「收藏夹」只读取 Safari 收藏夹栏（起始页个人收藏）的网页，列表干净无历史残留；切换到「全部缓存」可查看 Touch Icons Cache 中所有曾访问过的站点。图标读写始终作用于 Safari 图标缓存。</p>
      <p><b>本地模式（推荐）</b>：双击 <code>FavmanWeb.app</code> 即可自动连接；或运行 <code>bridge/favman-bridge.py</code> / <code>node bridge/favman-bridge.js</code>。</p>
      <ol>
        <li>修改前建议完全退出 Safari，并使其停留在起始页 <code>topsites://</code> 时再打开。</li>
        <li>左侧选站点，把图片（PNG/JPG/WebP/SVG/ICO 等）拖进右侧，自动转为 180×180 PNG（或直接拖到对应站点上）。</li>
        <li>选择图标风格：玻璃小 / 透明大 / 不透明大 / 玻璃大。</li>
        <li>点击「应用更改」重启 Safari；改图标后缓存文件夹会自动锁定，防止 Safari 覆盖。</li>
        <li>「清理站点列表」移除无图标残留；「恢复默认」删除缓存并重建。</li>
        <li><b>自适应完美图标</b>：若某些站点（如京东）在 Safari 起始页显示为矩形直角，是因为原图标四角不透明。点击「一键适配全部直角图标」会自动重制为 180×180 macOS 连续圆角透明图标，并设为「透明 · 大」风格；操作前会自动导出备份。</li>
        <li><b>清晰度增强</b>：拖入小尺寸图标时自动渐进放大并做 USM 锐化（可在「替换图标」下方调整导入清晰度）；也可在「清晰度增强」面板预览不同强度，对当前图标或全部偏糊图标一键锐化。批量操作前同样会自动导出 JSON 备份。</li>
      </ol>
      <p><b>浏览器模式</b>：完全离线运行，使用 sql.js 维护相同结构的 SQLite 数据库并用 JSZip 管理图标，数据保存在浏览器 IndexedDB，可导出为可直接覆盖 Safari 目录的 ZIP。</p>
      <p>图标资源：<a href="https://macosicons.com" target="_blank">macosicons.com</a> · <a href="https://icons8.com" target="_blank">icons8.com</a></p>
    `, [{ label: '知道了', cls: 'primary' }]);
  }

  /* ---------------- Events ---------------- */
  function bind() {
    $('#search').addEventListener('input', e => { state.search = e.target.value; render(); });
    $('#sourceTabs').addEventListener('click', async e => {
      const btn = e.target.closest('.src');
      if (!btn || btn.dataset.source === state.source) return;
      state.source = btn.dataset.source;
      render();
      if (state.mode === 'local') {
        const res = await loadSites();
        if (!res?.ok && res?.needGrant) showGrantDialog();
        render();
      }
    });
    $('#btnAddSite').onclick = addSite;
    $('#btnClean').onclick = cleanList;
    $('#btnDeleteSite').onclick = deleteSelected;
    $('#btnExport').onclick = exportBackup;
    $('#btnImport').onclick = () => {
      const i = document.createElement('input');
      i.type = 'file'; i.accept = '.json,.zip';
      i.onchange = () => { if (i.files[0]) importBackup(i.files[0]); };
      i.click();
    };
    $('#btnHelp').onclick = showHelp;
    $('#btnReset').onclick = resetDefault;
    $('#btnApply').onclick = applyChanges;
    $('#btnConnect').onclick = () => state.mode === 'local' ? disconnectLocal() : connectLocal();
    $('#btnWelcomeConnect').onclick = connectLocal;
    $('#btnWelcomeDemo').onclick = loadDemo;
    $('#btnToggleSidebar').onclick = () => $('#sidebar').classList.add('collapsed');
    $('#btnShowSidebar').onclick = () => $('#sidebar').classList.remove('collapsed');

    $('#styleOptions').addEventListener('click', e => {
      const btn = e.target.closest('.style-opt');
      if (btn && state.selected) setStyle(state.selected, Number(btn.dataset.style));
    });

    const dz = $('#dropzone');
    const fi = $('#fileInput');
    dz.onclick = () => { fi.dataset.host = state.selected || ''; fi.click(); };
    fi.onchange = () => { handleFiles(fi.files, fi.dataset.host || state.selected); fi.value = ''; };
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('dragover'); }));
    dz.addEventListener('drop', e => handleFiles(e.dataTransfer.files, state.selected));

    // Drag images directly onto sidebar site rows
    const list = $('#siteList');
    ['dragover', 'dragleave', 'drop'].forEach(ev => list.addEventListener(ev, e => {
      const item = e.target.closest('.site-item');
      if (!item) return;
      if (ev === 'drop') {
        e.preventDefault();
        item.classList.remove('site-drop-target');
        state.selected = item.dataset.host;
        handleFiles(e.dataTransfer.files, item.dataset.host);
      } else {
        e.preventDefault();
        item.classList.toggle('site-drop-target', ev === 'dragover');
      }
    }));

    $('#btnPerfectFix').onclick = async () => {
      if (!state.selected) return;
      if (await applyPerfectOne(state.selected)) {
        toast('已生成自适应完美图标，点击「应用更改」重启 Safari 生效', 'success');
      }
    };
    $('#btnPerfectAll').onclick = applyPerfectAll;
    $('#btnPerfectBatch').onclick = applyPerfectAll;
    $('#perfectShape').onchange = renderPerfect;
    $('#perfectPadding').onchange = renderPerfect;
    $('#clarityLevel').onchange = renderClarity;
    $('#btnClarityFix').onclick = async () => {
      if (!state.selected) return;
      if ($('#clarityLevel').value === 'off') { toast('请先选择清晰度增强强度', 'error'); return; }
      if (await applyClarityOne(state.selected)) {
        toast('已增强图标清晰度，点击「应用更改」重启 Safari 生效', 'success');
      }
    };
    $('#btnClarityAll').onclick = applyClarityAll;

    $('#btnFetchFavicon').onclick = () => state.selected && fetchFavicon(state.selected);
    $('#btnDownloadIcon').onclick = () => {
      const s = state.sites.find(x => x.host === state.selected);
      if (!s?.icon) { toast('当前没有可下载的图标', 'error'); return; }
      const a = document.createElement('a');
      a.href = s.icon; a.download = domainLabel(s.host) + '.png'; a.click();
    };
    $('#btnRemoveIcon').onclick = async () => {
      const host = state.selected;
      if (!host) return;
      if (state.mode === 'local') {
        // Restore Safari's default by removing the cached PNG and flag
        const r = await bridgePost('/api/remove-icon', { host });
        if (!r.ok) { toast(r.error || '移除失败', 'error'); return; }
        await loadSites();
      } else {
        state.zip.remove('Images/' + iconName(host));
        state.db.run('UPDATE cache_settings SET icon_is_in_cache = 0 WHERE host = ?', [host]);
        await persistBrowser();
        await syncBrowserState();
      }
      render();
      toast('已移除自定义图标，重启 Safari 后恢复默认');
    };

    $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') $('#modal').hidden = true; });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') $('#modal').hidden = true;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); }
    });
  }

  async function boot() {
    bind();
    const status = await checkBridge();
    if (status?.ok) {
      state.localReady = true;
      state.mode = 'local';
      startHeartbeat();
      const res = await loadSites();
      if (res?.ok) {
        render();
        toast(state.source === 'bookmarks' ? '已读取 Safari 收藏夹网页' : '已自动连接本地 Safari 图标缓存', 'success');
        return;
      }
      if (res?.needGrant) {
        render();
        connectLocal();
        return;
      }
      render();
      return;
    }
    await initBrowserWorkspace();
    render();
  }

  boot();
})();
