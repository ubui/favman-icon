import AppKit
import Foundation

// Minimal NSOpenPanel helper so the .app bundle obtains macOS TCC
// "user-selected folder" access to ~/Library/Safari/Touch Icons Cache,
// exactly like the native Favman "Grant Access" dialog.
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

let folder = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Safari/Touch Icons Cache", isDirectory: true)

let panel = NSOpenPanel()
panel.title = "授权访问 Safari 图标缓存"
panel.message = "请选择 Safari 的 Touch Icons Cache 文件夹，以允许 Favman Web 读取并修改起始页图标。"
panel.directoryURL = folder.deletingLastPathComponent()
panel.canChooseDirectories = true
panel.canChooseFiles = false
panel.allowsMultipleSelection = false
panel.prompt = "授权"
panel.isFloatingPanel = true

let response = panel.runModal()
if response == .OK, let url = panel.url {
    do {
        _ = try FileManager.default.contentsOfDirectory(atPath: url.path)
        let db = url.appendingPathComponent("TouchIconCacheSettings.db")
        _ = try Data(contentsOf: db)
        print("GRANTED \(url.path)")
    } catch {
        print("DENIED \(error.localizedDescription)")
    }
} else {
    print("CANCELLED")
}
