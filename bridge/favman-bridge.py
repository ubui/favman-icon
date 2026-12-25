#!/usr/bin/env python3
"""
Favman Web - local bridge (macOS)

A tiny stdlib-only HTTP server exposing Safari's Touch Icons Cache to the
Favman Web UI. It only listens on 127.0.0.1 and only ever reads/writes inside
~/Library/Safari/Touch Icons Cache (or SafariTechnologyPreview when selected).

Why it exists: browsers cannot directly access arbitrary local files/SQLite
databases. This bridge plays the same role as the "Grant Access" dialog in the
native Favman app, but works for any web browser.

Run:
    python3 favman-bridge.py [--port 8765] [--preview]

Then open http://127.0.0.1:8765/ in your browser.
"""

import argparse
import base64
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_NAME = "TouchIconCacheSettings.db"
IMAGES = "Images"
CACHE = "Touch Icons Cache"
MAX_UPLOAD = 12 * 1024 * 1024

TABLE_SCHEMA = """
CREATE TABLE IF NOT EXISTS cache_settings (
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
);
"""

LOCK = threading.Lock()


def cache_dir(preview=False):
    lib = os.path.expanduser("~/Library/Safari")
    if preview:
        lib = os.path.expanduser("~/Library/SafariTechnologyPreview")
    return os.path.join(lib, CACHE)


def db_path(preview=False):
    return os.path.join(cache_dir(preview), DB_NAME)


def images_dir(preview=False):
    return os.path.join(cache_dir(preview), IMAGES)


def md5_name(host):
    return hashlib.md5(host.encode("utf-8")).hexdigest().upper() + ".png"


def ensure_cache(preview=False):
    """Create the cache skeleton when Safari has never generated it."""
    base = cache_dir(preview)
    if not os.path.isdir(base):
        return False
    dbp = db_path(preview)
    img = images_dir(preview)
    if not os.path.isfile(dbp):
        conn = sqlite3.connect(dbp)
        conn.executescript(TABLE_SCHEMA)
        conn.commit()
        conn.close()
    os.makedirs(img, exist_ok=True)
    return True


def set_immutable(path, state):
    """Match Favman's folder-locking behaviour (chflags uchg / nouchg)."""
    flag = "uchg" if state else "nouchg"
    try:
        subprocess.run(["chflags", flag, path], check=False,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return True
    except OSError:
        return False


def unlock_cache(preview=False):
    base = cache_dir(preview)
    for p in (images_dir(preview), base):
        if os.path.exists(p):
            set_immutable(p, False)


def lock_images(preview=False):
    p = images_dir(preview)
    if os.path.isdir(p):
        return set_immutable(p, True)
    return False


def read_bookmarks():
    """Return Safari Favorites (Bookmarks bar) entries from Bookmarks.plist."""
    import plistlib, urllib.parse
    plist = os.path.join(os.path.expanduser('~/Library/Safari'), 'Bookmarks.plist')
    if not os.path.isfile(plist):
        return []
    with open(plist, 'rb') as f:
        data = plistlib.load(f)
    out, seen = [], set()
    def walk(node):
        if node.get('WebBookmarkType') == 'WebBookmarkTypeLeaf':
            u = node.get('URLString', '') or ''
            h = (urllib.parse.urlparse(u).hostname or '').lower()
            if h and h not in seen:
                seen.add(h)
                out.append({'title': (node.get('URIDictionary') or {}).get('title', ''), 'url': u, 'host': h})
        for child in node.get('Children', []):
            walk(child)
    for child in data.get('Children', []):
        if child.get('Title') == 'BookmarksBar':
            walk(child)
    return out


def read_bookmark_sites(preview=False):
    sites, _ = read_sites(preview)
    cache = {s['host'].lower(): s for s in sites}
    result = []
    for b in read_bookmarks():
        h = b['host']
        hit = cache.get(h) or cache.get(h[4:] if h.startswith('www.') else 'www.' + h)
        result.append({
            'host': hit['host'] if hit else h,
            'title': b['title'] or h,
            'url': b['url'],
            'transparency': hit['transparency'] if hit else 1,
            'iconIsInCache': hit['iconIsInCache'] if hit else False,
            'icon': hit['icon'] if hit else None,
            'inCache': bool(hit),
        })
    return result


def read_sites(preview=False):
    if not ensure_cache(preview):
        return [], False
    dbp = db_path(preview)
    # Read-only URI avoids creating -wal/-shm side files when Safari is running.
    uri = "file:" + urllib.parse.quote(dbp) + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True, timeout=2)
    try:
        rows = conn.execute(
            "SELECT host, transparency_analysis_result, icon_is_in_cache "
            "FROM cache_settings ORDER BY id DESC"
        ).fetchall()
    except sqlite3.DatabaseError:
        conn.close()
        return [], False
    conn.close()
    img = images_dir(preview)
    sites = []
    for host, transparency, in_cache in rows:
        path = os.path.join(img, md5_name(host))
        icon = None
        if os.path.isfile(path):
            try:
                with open(path, "rb") as f:
                    icon = "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")
            except OSError:
                pass
        sites.append({
            "host": host,
            "transparency": transparency if transparency is not None else 0,
            "iconIsInCache": bool(in_cache),
            "icon": icon,
        })
    return sites, True


def restart_safari(preview=False):
    app = "Safari Technology Preview" if preview else "Safari"
    subprocess.run(["osascript", "-e", 'tell application "' + app + '" to quit'],
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(0.6)
    subprocess.Popen(["open", "-a", app],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def valid_png(data):
    return data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24


def png_size(data):
    import struct
    return struct.unpack(">II", data[16:24])


ACTIVE_PORT = 8765


def args_port():
    return ACTIVE_PORT


class Handler(BaseHTTPRequestHandler):
    server_version = "FavmanBridge/1.0"

    def log_message(self, fmt, *args):
        print("[%s] " % self.log_message.__name__ + fmt % args, flush=True)

    def _preview(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        return q.get("preview", ["0"])[0] == "1"

    def _send(self, code, payload, ctype="application/json; charset=utf-8"):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if not isinstance(payload, bytes) else payload
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        # Allow localhost pages and the standalone file:// HTML to talk to the bridge
        origin = self.headers.get("Origin", "")
        if origin in ("", "null") or origin.startswith(("http://127.0.0.1", "http://localhost")):
            self.send_header("Access-Control-Allow-Origin", origin or "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > MAX_UPLOAD:
            raise ValueError("payload too large")
        return self.rfile.read(length)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/__bridge":
            self._send(200, {"ok": False, "error": "POST required"})
            return
        if path == "/api/__bridge_start__":
            self._send(200, {"ok": False, "error": "bridge already running"})
            return
        if path == "/api/status":
            preview = self._preview()
            base = cache_dir(preview)
            self._send(200, {
                "ok": True,
                "mode": "local",
                "platform": sys.platform,
                "cacheDir": base,
                "exists": os.path.isdir(base),
                "dbExists": os.path.isfile(db_path(preview)),
                "preview": preview,
            })
            return
        if path == "/api/bookmarks":
            with LOCK:
                try:
                    self._send(200, {"ok": True, "sites": read_bookmark_sites(self._preview())})
                except PermissionError as e:
                    self._send(200, {"ok": False, "error": str(e), "needGrant": True})
                except Exception as e:
                    self._send(200, {"ok": False, "error": str(e), "needGrant": False})
            return
        if path == "/api/grant":
            helper = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Contents", "MacOS", "grant_access")
            if not os.path.isfile(helper):
                self._send(200, {"ok": False, "error": "授权助手不可用"})
                return
            out = subprocess.run([helper], capture_output=True, text=True, timeout=180).stdout.strip()
            ok = out.startswith("GRANTED")
            self._send(200, {"ok": ok, "output": out, "error": None if ok else (out or "未获得授权")})
            return
        if path == "/api/sites":
            preview = self._preview()
            with LOCK:
                sites, ready = read_sites(preview)
            if not ready:
                try:
                    with open(db_path(preview), "rb"):
                        pass
                except PermissionError as e:
                    self._send(200, {"ok": False, "error": str(e), "needGrant": True})
                    return
                self._send(200, {"ok": False, "error": "table not ready",
                                 "hint": "请完全退出 Safari，再打开并停留在起始页 (topsites://)，然后点击「重试」"})
                return
            self._send(200, {"ok": True, "sites": sites})
            return
        if path == "/api/export":
            preview = self._preview()
            with LOCK:
                sites, ready = read_sites(preview)
            if not ready:
                self._send(400, {"ok": False, "error": "table not ready"})
                return
            self._send(200, {"ok": True, "sites": sites, "exportedAt": time.time()})
            return
        if path == "/":
            index = os.path.join(ROOT, "index.html")
            if os.path.isfile(index):
                with open(index, "rb") as f:
                    self._send(200, f.read(), "text/html; charset=utf-8")
                return
        # Static files from ROOT (no path traversal)
        rel = urllib.parse.unquote(path).lstrip("/")
        full = os.path.realpath(os.path.join(ROOT, rel))
        if not full.startswith(os.path.realpath(ROOT) + os.sep) or not os.path.isfile(full):
            self._send(404, {"ok": False, "error": "not found"})
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = {".js": "application/javascript", ".wasm": "application/wasm",
                 ".css": "text/css", ".html": "text/html", ".png": "image/png",
                 ".svg": "image/svg+xml"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)

    def do_OPTIONS(self):
        self._send(204, b"", "text/plain")

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        preview = self._preview()
        try:
            data = self._body()
            payload = json.loads(data.decode("utf-8")) if data else {}
        except Exception as e:
            self._send(400, {"ok": False, "error": str(e)})
            return

        with LOCK:
            try:
                if path == "/api/__bridge_start__":
                    # Allow the standalone web UI to auto-start this bridge on the same port.
                    if args_port() == 8765:
                        subprocess.Popen(
                            [sys.executable, os.path.abspath(__file__), "--port", "8765"],
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, start_new_session=True)
                        self._send(200, {"ok": True})
                    else:
                        self._send(400, {"ok": False, "error": "invalid port"})
                    return

                if path == "/api/icon":
                    host = payload.get("host", "")
                    b64 = payload.get("png", "")
                    if not host or not b64:
                        raise ValueError("missing host or png")
                    raw = base64.b64decode(b64.split(",", 1)[-1])
                    if not valid_png(raw):
                        raise ValueError("only PNG files are supported")
                    w, h = png_size(raw)
                    if w < 64 or h < 64 or w > 1024 or h > 1024:
                        raise ValueError("PNG 尺寸需在 64–1024px 之间（推荐 180×180）")
                    unlock_cache(preview)
                    img = images_dir(preview)
                    os.makedirs(img, exist_ok=True)
                    dest = os.path.join(img, md5_name(host))
                    tmp = dest + ".tmp"
                    with open(tmp, "wb") as f:
                        f.write(raw)
                    os.replace(tmp, dest)
                    dbp = db_path(preview)
                    if os.path.isfile(dbp):
                        conn = sqlite3.connect(dbp, timeout=3)
                        cur = conn.execute("UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ?", (host,))
                        if cur.rowcount == 0:
                            now = time.time() - 978307200
                            conn.execute(
                                "INSERT INTO cache_settings (host, last_request_date, request_count, "
                                "icon_is_in_cache, download_status_flags, transparency_analysis_result, "
                                "last_response_status_code) VALUES (?, ?, 1, 1, 1, 1, 200)", (host, now))
                        conn.commit()
                        conn.close()
                    lock_images(preview)
                    self._send(200, {"ok": True, "host": host, "width": w, "height": h,
                                     "icon": "data:image/png;base64," + b64.split(",", 1)[-1]})
                    return

                if path == "/api/style":
                    host = payload.get("host", "")
                    value = int(payload.get("transparency", 0))
                    if value not in (0, 1, 2, 3, 4):
                        raise ValueError("invalid style value")
                    unlock_cache(preview)
                    conn = sqlite3.connect(db_path(preview), timeout=3)
                    conn.execute("UPDATE cache_settings SET transparency_analysis_result = ? WHERE host = ?",
                                 (value, host))
                    conn.commit()
                    conn.close()
                    self._send(200, {"ok": True, "host": host, "transparency": value})
                    return

                if path == "/api/delete-site":
                    host = payload.get("host", "")
                    unlock_cache(preview)
                    conn = sqlite3.connect(db_path(preview), timeout=3)
                    conn.execute("DELETE FROM cache_settings WHERE host = ?", (host,))
                    conn.commit()
                    conn.close()
                    icon = os.path.join(images_dir(preview), md5_name(host))
                    if os.path.isfile(icon):
                        os.remove(icon)
                    self._send(200, {"ok": True})
                    return

                if path == "/api/remove-icon":
                    host = payload.get("host", "")
                    unlock_cache(preview)
                    conn = sqlite3.connect(db_path(preview), timeout=3)
                    conn.execute("UPDATE cache_settings SET icon_is_in_cache = 0 WHERE host = ?", (host,))
                    conn.commit()
                    conn.close()
                    icon = os.path.join(images_dir(preview), md5_name(host))
                    if os.path.isfile(icon):
                        os.remove(icon)
                    self._send(200, {"ok": True})
                    return

                if path == "/api/clean":
                    # Remove rows with no cached icon and orphan image files
                    unlock_cache(preview)
                    conn = sqlite3.connect(db_path(preview), timeout=3)
                    rows = conn.execute("SELECT host FROM cache_settings").fetchall()
                    conn.execute("DELETE FROM cache_settings WHERE icon_is_in_cache = 0 OR icon_is_in_cache IS NULL")
                    conn.commit()
                    conn.close()
                    img = images_dir(preview)
                    keep = {md5_name(r[0]) for r in rows}
                    removed = 0
                    if os.path.isdir(img):
                        for name in os.listdir(img):
                            if name.endswith(".png") and name not in keep:
                                try:
                                    os.remove(os.path.join(img, name))
                                    removed += 1
                                except OSError:
                                    pass
                    self._send(200, {"ok": True, "removedOrphans": removed})
                    return

                if path == "/api/import":
                    # Import a Favman Web backup bundle (JSON with base64 icons)
                    sites = payload.get("sites", [])
                    unlock_cache(preview)
                    conn = sqlite3.connect(db_path(preview), timeout=3)
                    img = images_dir(preview)
                    os.makedirs(img, exist_ok=True)
                    now = time.time() - 978307200  # Apple epoch (2001-01-01)
                    added = 0
                    for s in sites:
                        host = s.get("host", "")
                        if not host:
                            continue
                        row = conn.execute("SELECT id FROM cache_settings WHERE host = ?", (host,)).fetchone()
                        if row is None:
                            conn.execute(
                                "INSERT INTO cache_settings (host, last_request_date, request_count, "
                                "icon_is_in_cache, download_status_flags, transparency_analysis_result, "
                                "last_response_status_code) VALUES (?, ?, 1, 0, 1, ?, 200)",
                                (host, now, int(s.get("transparency", 0) or 0)))
                            added += 1
                        else:
                            conn.execute("UPDATE cache_settings SET transparency_analysis_result = ? WHERE host = ?",
                                         (int(s.get("transparency", 0) or 0), host))
                        b64 = s.get("icon")
                        if b64:
                            raw = base64.b64decode(b64.split(",", 1)[-1])
                            if valid_png(raw):
                                with open(os.path.join(img, md5_name(host)), "wb") as f:
                                    f.write(raw)
                                conn.execute("UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = ?", (host,))
                    conn.commit()
                    conn.close()
                    self._send(200, {"ok": True, "added": added})
                    return

                if path == "/api/reset":
                    base = cache_dir(preview)
                    unlock_cache(preview)
                    if os.path.isdir(base):
                        shutil.rmtree(base)
                    restart_safari(preview)
                    self._send(200, {"ok": True})
                    return

                if path == "/api/lock":
                    state = bool(payload.get("locked", True))
                    unlock_cache(preview)
                    if state:
                        lock_images(preview)
                    self._send(200, {"ok": True, "locked": state})
                    return

                if path == "/api/restart-safari":
                    restart_safari(preview)
                    self._send(200, {"ok": True})
                    return

                if path == "/api/init":
                    # "Grant Access": create the cache folder if missing, unlock it
                    base = cache_dir(preview)
                    try:
                        os.makedirs(os.path.join(base, IMAGES), exist_ok=True)
                        unlock_cache(preview)
                        conn = sqlite3.connect(db_path(preview), timeout=3)
                        conn.executescript(TABLE_SCHEMA)
                        conn.commit()
                        conn.close()
                    except PermissionError as e:
                        self._send(200, {"ok": False, "error": str(e), "needGrant": True})
                        return
                    self._send(200, {"ok": True, "cacheDir": base})
                    return

                self._send(404, {"ok": False, "error": "unknown endpoint"})
            except Exception as e:
                self._send(500, {"ok": False, "error": str(e)})


def main():
    ap = argparse.ArgumentParser(description="Favman Web local bridge")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--preview", action="store_true", help="Safari Technology Preview cache")
    args = ap.parse_args()
    global ACTIVE_PORT
    ACTIVE_PORT = args.port
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("Favman Web bridge running at http://127.0.0.1:%d/" % args.port, flush=True)
    print("Cache: %s" % cache_dir(args.preview), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nBye", flush=True)
        srv.server_close()


if __name__ == "__main__":
    main()
