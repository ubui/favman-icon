#!/usr/bin/env python3
"""Build the single-file, click-to-run Favman Web application.

Output: FavmanWeb.app  (a directory with .app extension — macOS treats it as an
application bundle so double-click launches it directly with no install, no
dependencies, no separate bridge script).

Inside the bundle:
  Contents/MacOS/FavmanWeb        executable Node/Python self-extracting launcher
  Contents/Resources/index.html   full UI with inlined CSS + JS + vendor libs
"""
import os
import sys
import stat
import shutil
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'FavmanWeb.app')


def read(name):
    with open(os.path.join(HERE, name), 'r', encoding='utf-8') as f:
        return f.read()


def build_html():
    html = read('index.html')
    css = read('styles.css')
    jszip = read('vendor/jszip.min.js')
    sqlasm = read('vendor/sql-asm.js')
    app = read('app.js')
    # Inline local assets so the HTML works from file:// with zero sibling files
    import base64
    favicon = base64.b64encode(read('favicon.svg').encode('utf-8')).decode('ascii')
    html = html.replace('<link rel="icon" href="favicon.svg" type="image/svg+xml">',
                        '<link rel="icon" href="data:image/svg+xml;base64,' + favicon + '">')
    html = html.replace('<link rel="stylesheet" href="styles.css">', '<style>\n' + css + '\n</style>')
    html = html.replace('<script src="vendor/jszip.min.js"></script>', '<script>\n' + jszip + '\n</script>')
    html = html.replace('<script src="app.js"></script>',
                        '<script>\n' + sqlasm + '\n</script>\n<script>window.__FAVMAN_STANDALONE__=true;</script>\n<script>\n' + app + '\n</script>')
    return html


def build_launcher(html):
    bridge = read('bridge/favman-bridge.js')
    # Replace static-file serving with the inlined HTML + embedded bridge source
    bridge = bridge.replace("const ROOT = path.resolve(__dirname, '..');",
                            "const ROOT = path.resolve(__dirname, '..');\nconst EMBEDDED_HTML = __EMBEDDED_HTML__;\nconst BRIDGE_SOURCE = __BRIDGE_SOURCE__;")
    # Serve the single HTML page and a copy of the bridge script for downloading
    bridge = bridge.replace(
        "      // Static files\n      const rel = decodeURIComponent(p).replace(/^\\/+/, '') || 'index.html';",
        """      if (p === '/bridge.js') return send(res, 200, Buffer.from(BRIDGE_SOURCE), 'application/javascript; charset=utf-8');
      if (p === '/' || p === '/index.html') return send(res, 200, Buffer.from(EMBEDDED_HTML), 'text/html; charset=utf-8');
      // Static files
      const rel = decodeURIComponent(p).replace(/^\\/+/, '') || 'index.html';""")
    # Auto start browser if launched by double-click
    bridge += """
if (process.env.FAVMAN_NO_OPEN !== '1') {
  const url = 'http://127.0.0.1:' + port + '/';
  const cmd = process.platform === 'darwin' ? 'open' : (process.platform === 'win32' ? 'cmd' : 'xdg-open');
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try { require('child_process').spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(); } catch {}
}
"""
    import json
    bridge = bridge.replace('__EMBEDDED_HTML__', json.dumps(html))
    bridge = bridge.replace('__BRIDGE_SOURCE__', json.dumps(read('bridge/favman-bridge.js')))
    return '#!/usr/bin/env node\n' + bridge


def main():
    exe = os.path.join(OUT, 'Contents', 'MacOS', 'FavmanWeb')
    res = os.path.join(OUT, 'Contents', 'Resources')
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(os.path.dirname(exe), exist_ok=True)
    os.makedirs(res, exist_ok=True)
    # Generate the macOS app icon (.icns) and matching vector favicon first
    try:
        subprocess.run([sys.executable, os.path.join(HERE, 'make_icon.py')], check=True)
    except Exception as e:
        print('Warning: icon generation failed:', e)
    html = build_html()
    launcher = build_launcher(html)
    with open(exe, 'w', encoding='utf-8') as f:
        f.write(launcher)
    os.chmod(exe, 0o755)
    # Compile the TCC "Grant Access" helper into the bundle (Apple Swift, no deps)
    helper_src = os.path.join(HERE, 'grant_access.swift')
    helper_bin = os.path.join(os.path.dirname(exe), 'grant_access')
    if os.path.exists(helper_src):
        try:
            subprocess.run(['swiftc', '-O', '-framework', 'AppKit', '-o', helper_bin, helper_src],
                           check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            os.chmod(helper_bin, 0o755)
            print('Auth helper:', helper_bin)
        except Exception as e:
            print('Warning: auth helper compile failed:', e)
    with open(os.path.join(res, 'app.html'), 'w', encoding='utf-8') as f:
        f.write(html)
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
<key>LSMinimumSystemVersion</key><string>10.13</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
""")
    print('Built:', OUT)
    print('Single HTML:', os.path.join(res, 'app.html'), len(html), 'bytes')
    print('Launcher:', exe, len(launcher), 'bytes')


if __name__ == '__main__':
    main()
