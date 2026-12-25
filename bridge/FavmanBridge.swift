import Foundation
import AppKit
import SQLite3
import CryptoKit
import Darwin

// Native, dependency-free local bridge for Favman Web.
// Compiled into FavmanWeb.app/Contents/MacOS/FavmanWeb so double-clicking
// the app in Finder works without Node, Python, or the sqlite3 CLI.

let args = CommandLine.arguments
let port: Int = {
    if let i = args.firstIndex(of: "--port"), i + 1 < args.count { return Int(args[i + 1]) ?? 8765 }
    return 8765
}()
let isPreview = args.contains("--preview")
let doGrantOnly = args.contains("--grant")
let noOpen = ProcessInfo.processInfo.environment["FAVMAN_NO_OPEN"] == "1"

let home = FileManager.default.homeDirectoryForCurrentUser
let safariLib = home.appendingPathComponent("Library/Safari", isDirectory: true)
let cacheDir = isPreview
    ? home.appendingPathComponent("Library/SafariTechnologyPreview/Touch Icons Cache", isDirectory: true)
    : safariLib.appendingPathComponent("Touch Icons Cache", isDirectory: true)
let dbPath = cacheDir.appendingPathComponent("TouchIconCacheSettings.db")
let imagesDir = cacheDir.appendingPathComponent("Images", isDirectory: true)
let bookmarksPath = safariLib.appendingPathComponent("Bookmarks.plist")
let resourcesDir = Bundle.main.resourceURL ?? home

// Page-lifetime tracking: close the browser tab -> quit the app automatically.
let startupTime = Date()
let heartbeatLock = NSLock()
var lastHeartbeat = Date()
var hasConnectedPage = false
var byeReceived = false

func notePageActivity() {
    heartbeatLock.lock()
    lastHeartbeat = Date()
    hasConnectedPage = true
    heartbeatLock.unlock()
}

func notePageOpened() {
    heartbeatLock.lock()
    lastHeartbeat = Date()
    hasConnectedPage = true
    byeReceived = false
    heartbeatLock.unlock()
}

func startLifetimeMonitor() {
    DispatchQueue.global(qos: .utility).async {
        while true {
            Thread.sleep(forTimeInterval: 1)
            heartbeatLock.lock()
            let connected = hasConnectedPage
            let bye = byeReceived
            let idle = Date().timeIntervalSince(lastHeartbeat)
            heartbeatLock.unlock()
            if connected && idle > 3 && bye {
                exit(0)
            }
            if connected && idle > 75 {
                exit(0)
            }
            if !connected && Date().timeIntervalSince(startupTime) > 120 {
                exit(0)
            }
        }
    }
}

let SCHEMA = """
CREATE TABLE IF NOT EXISTS cache_settings (
 id INTEGER PRIMARY KEY AUTOINCREMENT, host TEXT NOT NULL UNIQUE,
 last_request_date REAL NOT NULL, last_request_was_in_user_loaded_page BOOLEAN NOT NULL DEFAULT 0,
 request_count INTEGER NOT NULL DEFAULT 0, icon_is_in_cache BOOLEAN NOT NULL DEFAULT 0,
 download_status_flags INTEGER NOT NULL DEFAULT 0, extracted_color BLOB NULL,
 transparency_analysis_result INTEGER NOT NULL DEFAULT 0, uuid TEXT NULL,
 last_response_status_code INTEGER NOT NULL DEFAULT 0);
"""

func md5Hex(_ s: String) -> String {
    Insecure.MD5.hash(data: Data(s.utf8)).map { String(format: "%02hhx", $0) }.joined().uppercased()
}
func iconFileName(_ host: String) -> String { md5Hex(host) + ".png" }
func sqlQuote(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "''") + "'" }
func jsonData(_ obj: Any) -> Data { (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8) }
func appleEpochNow() -> Double { Date().timeIntervalSinceReferenceDate }

func isPng(_ d: Data) -> Bool {
    let sig: [UInt8] = [137, 80, 78, 71, 13, 10, 26, 10]
    guard d.count >= 24 else { return false }
    return Array(d.prefix(8)) == sig
}
func pngSize(_ d: Data) -> (Int, Int) {
    d.withUnsafeBytes { b in
        (Int(b.load(fromByteOffset: 16, as: UInt32.self).bigEndian),
         Int(b.load(fromByteOffset: 20, as: UInt32.self).bigEndian))
    }
}
func isPermissionError(_ e: Error) -> Bool {
    let s = String(describing: e).lowercased()
    return s.contains("permission") || s.contains("denied") || s.contains("eperm")
        || s.contains("code=23") || s.contains("unable to open database")
}

// MARK: - SQLite

func queryRows(_ sql: String, readonly: Bool = true) throws -> [[String: Any]] {
    var db: OpaquePointer?
    let flags: Int32 = readonly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE)
    let rc = sqlite3_open_v2(dbPath.path, &db, flags, nil)
    guard rc == SQLITE_OK, let handle = db else {
        if let db { sqlite3_close(db) }
        throw NSError(domain: "SQLite", code: Int(rc), userInfo: [NSLocalizedDescriptionKey: "unable to open database: \(dbPath.path)"])
    }
    defer { sqlite3_close(handle) }
    var stmt: OpaquePointer?
    guard sqlite3_prepare_v2(handle, sql, -1, &stmt, nil) == SQLITE_OK, let s = stmt else {
        throw NSError(domain: "SQLite", code: Int(sqlite3_errcode(handle)),
                      userInfo: [NSLocalizedDescriptionKey: String(cString: sqlite3_errmsg(handle))])
    }
    defer { sqlite3_finalize(s) }
    let cols = Int(sqlite3_column_count(s))
    var rows: [[String: Any]] = []
    while sqlite3_step(s) == SQLITE_ROW {
        var row: [String: Any] = [:]
        for i in 0..<cols {
            let key = String(cString: sqlite3_column_name(s, Int32(i)))
            switch sqlite3_column_type(s, Int32(i)) {
            case SQLITE_INTEGER: row[key] = Int(sqlite3_column_int64(s, Int32(i)))
            case SQLITE_FLOAT:   row[key] = Double(sqlite3_column_double(s, Int32(i)))
            case SQLITE_TEXT:    row[key] = String(cString: sqlite3_column_text(s, Int32(i)))
            case SQLITE_BLOB:
                if let p = sqlite3_column_blob(s, Int32(i)) {
                    row[key] = Data(bytes: p, count: Int(sqlite3_column_bytes(s, Int32(i))))
                } else { row[key] = NSNull() }
            default: row[key] = NSNull()
            }
        }
        rows.append(row)
    }
    return rows
}

func execSQL(_ sql: String, readonly: Bool = false) throws {
    var db: OpaquePointer?
    let flags: Int32 = readonly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE)
    let rc = sqlite3_open_v2(dbPath.path, &db, flags, nil)
    guard rc == SQLITE_OK, let handle = db else {
        if let db { sqlite3_close(db) }
        throw NSError(domain: "SQLite", code: Int(rc), userInfo: [NSLocalizedDescriptionKey: "unable to open database: \(dbPath.path)"])
    }
    defer { sqlite3_close(handle) }
    var err: UnsafeMutablePointer<CChar>?
    let r = sqlite3_exec(handle, sql, nil, nil, &err)
    if r != SQLITE_OK {
        let msg = err.map { String(cString: $0) } ?? "sqlite error"
        sqlite3_free(err)
        throw NSError(domain: "SQLite", code: Int(r), userInfo: [NSLocalizedDescriptionKey: msg])
    }
}

func setImmutable(_ path: String, _ lock: Bool) {
    guard FileManager.default.fileExists(atPath: path) else { return }
    chflags(path, lock ? UInt32(UF_IMMUTABLE) : 0)
}
func unlockCache() {
    setImmutable(imagesDir.path, false)
    setImmutable(cacheDir.path, false)
}
func lockImages() { setImmutable(imagesDir.path, true) }

func ensureCache() throws {
    try FileManager.default.createDirectory(at: imagesDir, withIntermediateDirectories: true)
    if !FileManager.default.fileExists(atPath: dbPath.path) {
        try execSQL(SCHEMA)
    }
}

// MARK: - Data reading

func readSites() throws -> [[String: Any]] {
    let rows = try queryRows("SELECT host, transparency_analysis_result, icon_is_in_cache FROM cache_settings ORDER BY id DESC")
    return rows.compactMap { r in
        guard let host = r["host"] as? String else { return nil }
        let file = imagesDir.appendingPathComponent(iconFileName(host))
        let icon = (try? Data(contentsOf: file)).map { "data:image/png;base64," + $0.base64EncodedString() }
        return [
            "host": host,
            "transparency": r["transparency_analysis_result"] as? Int ?? 0,
            "iconIsInCache": (r["icon_is_in_cache"] as? Int ?? 0) != 0,
            "icon": icon ?? NSNull()
        ]
    }
}

func readBookmarks() throws -> [[String: Any]] {
    let data = try Data(contentsOf: bookmarksPath)
    guard let plist = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else { return [] }
    var out: [[String: Any]] = []
    var seen = Set<String>()
    func walk(_ node: [String: Any]) {
        if node["WebBookmarkType"] as? String == "WebBookmarkTypeLeaf",
           let url = node["URLString"] as? String,
           let host = URLComponents(string: url)?.host?.lowercased(), !host.isEmpty, !seen.contains(host) {
            seen.insert(host)
            let title = (node["URIDictionary"] as? [String: Any])?["title"] as? String ?? ""
            out.append(["title": title, "url": url, "host": host])
        }
        if let children = node["Children"] as? [[String: Any]] {
            for c in children { walk(c) }
        }
    }
    if let children = plist["Children"] as? [[String: Any]] {
        for c in children where c["Title"] as? String == "BookmarksBar" { walk(c) }
    }
    return out
}

func readBookmarkSites() throws -> [[String: Any]] {
    var cache: [String: [String: Any]] = [:]
    for s in try readSites() {
        if let h = s["host"] as? String { cache[h.lowercased()] = s }
    }
    return try readBookmarks().map { b in
        let h = b["host"] as? String ?? ""
        let alt = h.hasPrefix("www.") ? String(h.dropFirst(4)) : "www." + h
        let hit = cache[h] ?? cache[alt]
        return [
            "host": hit?["host"] ?? h,
            "title": (b["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? h,
            "url": b["url"] ?? "",
            "transparency": hit?["transparency"] ?? 1,
            "iconIsInCache": hit?["iconIsInCache"] ?? false,
            "icon": hit?["icon"] ?? NSNull(),
            "inCache": hit != nil
        ]
    }
}

// MARK: - Actions

func restartSafari() {
    let bundle = isPreview ? "com.apple.SafariTechnologyPreview" : "com.apple.Safari"
    let appName = isPreview ? "Safari Technology Preview" : "Safari"
    for app in NSWorkspace.shared.runningApplications where app.bundleIdentifier == bundle {
        app.terminate()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
        NSWorkspace.shared.open(URL(fileURLWithPath: "/Applications/\(appName).app"))
    }
}

func showGrantPanel() -> String {
    var result = "CANCELLED"
    let sem = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.activate(ignoringOtherApps: true)
        let panel = NSOpenPanel()
        panel.title = "授权访问 Safari 图标缓存"
        panel.message = "请选择 ~/Library/Safari 文件夹，以允许 Favman Web 读取收藏夹并修改起始页图标。"
        panel.directoryURL = safariLib.deletingLastPathComponent()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "授权"
        if panel.runModal() == .OK, let url = panel.url {
            do {
                _ = try Data(contentsOf: url.appendingPathComponent("Bookmarks.plist"))
                _ = try Data(contentsOf: url.appendingPathComponent("Touch Icons Cache/TouchIconCacheSettings.db"))
                result = "GRANTED \(url.path)"
            } catch {
                result = "DENIED \(error.localizedDescription)"
            }
        }
        sem.signal()
    }
    sem.wait()
    return result
}

func decodeBase64(_ raw: String) -> Data? {
    let clean = raw.contains(",") ? String(raw.split(separator: ",").last ?? "") : raw
    return Data(base64Encoded: clean)
}

// MARK: - HTTP routing

func handleRequest(method: String, path: String, query: [String: String], body: Data) -> (Int, String, Data) {
    let ok = { (obj: Any) -> (Int, String, Data) in (200, "application/json; charset=utf-8", jsonData(obj)) }
    let fail = { (msg: String, needGrant: Bool) -> (Int, String, Data) in
        (200, "application/json; charset=utf-8", jsonData(["ok": false, "error": msg, "needGrant": needGrant]))
    }
    if method == "OPTIONS" { return (204, "text/plain", Data()) }

    do {
        switch path {
        case "/api/ping":
            notePageActivity()
            return ok(["ok": true])

        case "/api/bye", "/api/leave":
            heartbeatLock.lock()
            byeReceived = true
            heartbeatLock.unlock()
            return ok(["ok": true])

        case "/api/status":
            return ok(["ok": true, "mode": "local", "platform": "darwin",
                       "cacheDir": cacheDir.path,
                       "exists": FileManager.default.fileExists(atPath: cacheDir.path),
                       "dbExists": FileManager.default.fileExists(atPath: dbPath.path),
                       "preview": isPreview])

        case "/api/debug":
            let readLen = (try? Data(contentsOf: dbPath).count) ?? -1
            let bmLen = (try? Data(contentsOf: bookmarksPath).count) ?? -1
            return ok(["home": home.path, "readLen": readLen, "bmLen": bmLen, "cacheDir": cacheDir.path])

        case "/api/__bridge_start__":
            // Already running (this binary is the bridge)
            return ok(["ok": true])

        case "/api/grant":
            let out = showGrantPanel()
            return ok(["ok": out.hasPrefix("GRANTED"), "output": out,
                       "error": out.hasPrefix("GRANTED") ? NSNull() : (out.isEmpty ? "未获得授权" : out)])

        case "/api/init":
            do {
                try ensureCache()
                unlockCache()
                return ok(["ok": true, "cacheDir": cacheDir.path])
            } catch {
                return fail(String(describing: error), isPermissionError(error))
            }

        case "/api/bookmarks":
            do { return ok(["ok": true, "sites": try readBookmarkSites()]) }
            catch { return fail(String(describing: error), isPermissionError(error)) }

        case "/api/sites", "/api/export":
            do { return ok(["ok": true, "sites": try readSites()]) }
            catch { return fail(String(describing: error), isPermissionError(error)) }

        case "/api/icon":
            guard let p = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                  let host = p["host"] as? String, !host.isEmpty,
                  let png = decodeBase64((p["png"] as? String) ?? "") else {
                return ok(["ok": false, "error": "缺少 host 或图片数据"])
            }
            guard isPng(png) else { return ok(["ok": false, "error": "只支持 PNG 图标"]) }
            let (w, h) = pngSize(png)
            guard w >= 64, h >= 64, w <= 1024, h <= 1024 else {
                return ok(["ok": false, "error": "PNG 尺寸需在 64–1024px 之间"])
            }
            try ensureCache()
            unlockCache()
            let dest = imagesDir.appendingPathComponent(iconFileName(host))
            try png.write(to: dest.appendingPathExtension("tmp"))
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.moveItem(at: dest.appendingPathExtension("tmp"), to: dest)
            let q = sqlQuote(host)
            try execSQL("""
                UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = \(q);
                INSERT INTO cache_settings (host, last_request_date, request_count, icon_is_in_cache,
                  download_status_flags, transparency_analysis_result, last_response_status_code)
                  SELECT \(q), \(appleEpochNow()), 1, 1, 1, 1, 200
                  WHERE NOT EXISTS (SELECT 1 FROM cache_settings WHERE host = \(q));
                """)
            lockImages()
            return ok(["ok": true, "host": host, "width": w, "height": h,
                       "icon": "data:image/png;base64," + png.base64EncodedString()])

        case "/api/style":
            guard let p = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                  let host = p["host"] as? String,
                  let v = p["transparency"] as? Int, (0...4).contains(v) else {
                return ok(["ok": false, "error": "参数无效"])
            }
            unlockCache()
            try execSQL("UPDATE cache_settings SET transparency_analysis_result = \(v) WHERE host = \(sqlQuote(host));")
            return ok(["ok": true, "host": host, "transparency": v])

        case "/api/delete-site", "/api/remove-icon":
            guard let p = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                  let host = p["host"] as? String else { return ok(["ok": false, "error": "缺少 host"]) }
            unlockCache()
            let q = sqlQuote(host)
            let sql = path == "/api/delete-site"
                ? "DELETE FROM cache_settings WHERE host = \(q);"
                : "UPDATE cache_settings SET icon_is_in_cache = 0 WHERE host = \(q);"
            try execSQL(sql)
            let f = imagesDir.appendingPathComponent(iconFileName(host))
            if FileManager.default.fileExists(atPath: f.path) { try FileManager.default.removeItem(at: f) }
            return ok(["ok": true])

        case "/api/clean":
            unlockCache()
            let rows = try queryRows("SELECT host FROM cache_settings")
            try execSQL("DELETE FROM cache_settings WHERE icon_is_in_cache = 0 OR icon_is_in_cache IS NULL;")
            let keep = Set(rows.compactMap { ($0["host"] as? String).map(iconFileName) })
            var removed = 0
            if let files = try? FileManager.default.contentsOfDirectory(atPath: imagesDir.path) {
                for f in files where f.hasSuffix(".png") && !keep.contains(f) {
                    if (try? FileManager.default.removeItem(at: imagesDir.appendingPathComponent(f))) != nil { removed += 1 }
                }
            }
            return ok(["ok": true, "removedOrphans": removed])

        case "/api/import":
            guard let p = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
                  let sites = p["sites"] as? [[String: Any]] else { return ok(["ok": false, "error": "参数无效"]) }
            unlockCache()
            try ensureCache()
            var statements = ""
            for s in sites {
                guard let host = s["host"] as? String, !host.isEmpty else { continue }
                let q = sqlQuote(host)
                let t = (s["transparency"] as? Int) ?? 0
                statements += """
                    INSERT OR IGNORE INTO cache_settings (host, last_request_date, request_count,
                      icon_is_in_cache, download_status_flags, transparency_analysis_result, last_response_status_code)
                      VALUES (\(q), \(appleEpochNow()), 1, 0, 1, \(t), 200);
                    UPDATE cache_settings SET transparency_analysis_result = \(t) WHERE host = \(q);
                    """
                if let icon = s["icon"] as? String, let png = decodeBase64(icon), isPng(png) {
                    try png.write(to: imagesDir.appendingPathComponent(iconFileName(host)))
                    statements += "UPDATE cache_settings SET icon_is_in_cache = 1 WHERE host = \(q);\n"
                }
            }
            if !statements.isEmpty { try execSQL(statements) }
            return ok(["ok": true])

        case "/api/lock":
            unlockCache()
            if let p = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
               let locked = p["locked"] as? Bool, locked { lockImages() }
            return ok(["ok": true])

        case "/api/reset":
            unlockCache()
            try? FileManager.default.removeItem(at: cacheDir)
            restartSafari()
            return ok(["ok": true])

        case "/api/restart-safari":
            restartSafari()
            return ok(["ok": true])

        default:
            // Static resources from Contents/Resources
            if path == "/" || path == "/index.html" { notePageOpened() }
            let rel = (path == "/" || path == "/index.html") ? "app.html" : String(path.dropFirst())
            let file = resourcesDir.appendingPathComponent(rel)
            let base = resourcesDir.path + "/"
            guard file.path.hasPrefix(base), FileManager.default.fileExists(atPath: file.path),
                  let data = try? Data(contentsOf: file) else {
                return (404, "application/json; charset=utf-8", jsonData(["ok": false, "error": "not found"]))
            }
            let ext = file.pathExtension.lowercased()
            let ctype = ["html": "text/html; charset=utf-8", "js": "application/javascript; charset=utf-8",
                         "css": "text/css", "svg": "image/svg+xml", "png": "image/png",
                         "wasm": "application/wasm"][ext] ?? "application/octet-stream"
            return (200, ctype, data)
        }
    } catch {
        return fail(String(describing: error), isPermissionError(error))
    }
}

// MARK: - Minimal HTTP/1.1 server over loopback

func findHeaderEnd(_ b: [UInt8]) -> Int? {
    if b.count < 4 { return nil }
    for i in 0...(b.count - 4) {
        if b[i] == 13 && b[i + 1] == 10 && b[i + 2] == 13 && b[i + 3] == 10 { return i + 4 }
    }
    return nil
}

func sendHTTP(_ fd: Int32, status: Int, contentType: String, body: Data) {
    let reason: String
    switch status {
    case 200: reason = "OK"
    case 204: reason = "No Content"
    case 404: reason = "Not Found"
    default: reason = "OK"
    }
    let head = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: \(contentType)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n"
    var data = Data(head.utf8)
    data.append(body)
    data.withUnsafeBytes { raw in
        guard let p = raw.baseAddress else { return }
        var sent = 0
        while sent < data.count {
            let n = write(fd, p.advanced(by: sent), data.count - sent)
            if n <= 0 { break }
            sent += n
        }
    }
}

func handleClient(_ fd: Int32) {
    defer { close(fd) }
    var buf = [UInt8]()
    var headerEnd: Int? = nil
    let chunk = UnsafeMutableRawPointer.allocate(byteCount: 16384, alignment: 1)
    defer { chunk.deallocate() }
    while headerEnd == nil {
        let n = read(fd, chunk, 16384)
        if n <= 0 { return }
        buf.append(contentsOf: UnsafeBufferPointer(start: chunk.assumingMemoryBound(to: UInt8.self), count: n))
        headerEnd = findHeaderEnd(buf)
        if buf.count > 2_000_000 { return }
    }
    let end = headerEnd!
    let headerText = String(decoding: buf[0..<end], as: UTF8.self)
    let lines = headerText.components(separatedBy: "\r\n")
    let first = lines.first?.components(separatedBy: " ") ?? []
    let method = first.first ?? "GET"
    let target = first.count > 1 ? first[1] : "/"
    var contentLength = 0
    for line in lines.dropFirst() {
        if line.lowercased().hasPrefix("content-length:") {
            contentLength = Int(line.components(separatedBy: ":").dropFirst().joined(separator: ":").trimmingCharacters(in: .whitespaces)) ?? 0
        }
    }
    var body = Data(buf[end..<buf.count])
    while body.count < contentLength {
        let n = read(fd, chunk, 16384)
        if n <= 0 { break }
        body.append(chunk.assumingMemoryBound(to: UInt8.self), count: n)
    }
    if body.count > contentLength { body = body.prefix(contentLength) }

    let url = URLComponents(string: target)
    let path = url?.path ?? "/"
    var query: [String: String] = [:]
    for item in url?.queryItems ?? [] { query[item.name] = item.value ?? "" }
    let (status, ctype, response) = handleRequest(method: method, path: path, query: query, body: body)
    sendHTTP(fd, status: status, contentType: ctype, body: response)
}

func startServer() {
    signal(SIGPIPE, SIG_IGN)
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { exit(1) }
    var reuse: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_in()
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = UInt16(port).bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let bindRC = withUnsafePointer(to: &addr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
            bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    guard bindRC == 0 else { print("bind failed"); exit(1) }
    guard listen(fd, 32) == 0 else { print("listen failed"); exit(1) }
    print("Favman Web native bridge at http://127.0.0.1:\(port)/")
    while true {
        let cfd = accept(fd, nil, nil)
        if cfd < 0 { continue }
        DispatchQueue.global(qos: .userInitiated).async { handleClient(cfd) }
    }
}

// MARK: - Entry

if doGrantOnly {
    print(showGrantPanel())
    exit(0)
}

startLifetimeMonitor()
DispatchQueue.global().async { startServer() }
Thread.sleep(forTimeInterval: 0.35)
if !noOpen {
    NSWorkspace.shared.open(URL(string: "http://127.0.0.1:\(port)/")!)
}
RunLoop.main.run()
