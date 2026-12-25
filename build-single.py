#!/usr/bin/env python3
"""Build FavmanWeb.app — a native, click-to-run macOS application.

The app executable is compiled from bridge/FavmanBridge.swift (Swift + system
SQLite3 + CryptoKit + AppKit), so double-clicking in Finder needs no Node,
Python, sqlite3 CLI, or any installation. The full web UI (HTML/CSS/JS +
sql.js + JSZip) is stored in Contents/Resources/app.html.
"""
import base64
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'FavmanWeb.app')


def read(name):
    with open(os.path.join(HERE, name), 'r', encoding='utf-8') as f:
        return f.read()


def build_html():
    html = read('index.html')
    css = read('styles.css')
    jszip = read('vendor/jszip.min.js')
    app = read('app.js')
    favicon = base64.b64encode(read('favicon.svg').encode('utf-8')).decode('ascii')
    html = html.replace('<link rel="icon" href="favicon.svg" type="image/svg+xml">',
                        '<link rel="icon" href="data:image/svg+xml;base64,' + favicon + '">')
    html = html.replace('<link rel="stylesheet" href="styles.css">', '<style>\n' + css + '\n</style>')
    html = html.replace('<script src="vendor/jszip.min.js"></script>', '<script>\n' + jszip + '\n</script>')
    # sql.js is NOT inlined: it loads on demand only in browser mode (WASM build
    # shipped alongside app.html), keeping local-mode startup tiny.
    html = html.replace('<script src="app.js"></script>',
                        '<script>window.__FAVMAN_STANDALONE__=true;</script>\n<script>\n' + app + '\n</script>')
    return html


def main():
    exe = os.path.join(OUT, 'Contents', 'MacOS', 'FavmanWeb')
    res = os.path.join(OUT, 'Contents', 'Resources')
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(os.path.dirname(exe), exist_ok=True)
    os.makedirs(res, exist_ok=True)

    # 1. App icon (.icns) and matching vector favicon
    subprocess.run([sys.executable, os.path.join(HERE, 'make_icon.py')], check=True)
    html = build_html()

    # 2. Compile the native bridge (zero external runtime dependencies)
    bridge_swift = os.path.join(HERE, 'bridge', 'FavmanBridge.swift')
    subprocess.run(['swiftc', '-O', '-framework', 'AppKit', '-framework', 'CryptoKit',
                    '-o', exe, bridge_swift], check=True)
    os.chmod(exe, 0o755)

    # 3. Embedded web UI + on-demand WASM SQLite engine
    with open(os.path.join(res, 'app.html'), 'w', encoding='utf-8') as f:
        f.write(html)
    for asset in ('sql-wasm.js', 'sql-wasm.wasm'):
        shutil.copy2(os.path.join(HERE, 'vendor', asset), os.path.join(res, asset))

    # 4. Bundle metadata
    with open(os.path.join(OUT, 'Contents', 'Info.plist'), 'w', encoding='utf-8') as f:
        f.write("""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Favman Web</string>
<key>CFBundleDisplayName</key><string>Favman Web</string>
<key>CFBundleIdentifier</key><string>local.favman.web</string>
<key>CFBundleVersion</key><string>1.0</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleExecutable</key><string>FavmanWeb</string>
<key>CFBundleIconFile</key><string>AppIcon.icns</string>
<key>CFBundleIconName</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>10.15</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
""")
    # Clear extended attributes (incl. macOS provenance, which is re-added
    # asynchronously by the system) and ad-hoc sign with a few retries
    import time
    for attempt in range(6):
        subprocess.run(['xattr', '-dr', 'com.apple.provenance', OUT], check=False)
        subprocess.run(['xattr', '-cr', OUT], check=False)
        r = subprocess.run(['codesign', '--force', '--deep', '--sign', '-', OUT],
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if r.returncode == 0:
            break
        time.sleep(0.3)
    else:
        print('Warning: codesign failed:', r.stderr.decode('utf-8', 'ignore').strip())

    print('Built:', OUT)
    print('Native executable:', exe, os.path.getsize(exe), 'bytes')
    print('Embedded app.html:', os.path.join(res, 'app.html'), len(html), 'bytes')


if __name__ == '__main__':
    main()
