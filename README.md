# Favman Web

Safari 起始页 / 收藏夹大图标管理器的 Web 版，参照 [Favman](https://github.com/shy-neon/Favman) 的功能与 Safari 缓存格式实现。

## 点击即用（推荐）

项目根目录的 **`FavmanWeb.app`** 是已编译好的原生 macOS 应用（Swift + 系统 SQLite3 / CryptoKit / AppKit），**运行不依赖 Node、Python、sqlite3 CLI 或任何安装**，在访达中双击即可：
- 自动启动本机 127.0.0.1:8765 服务并打开浏览器
- 关闭浏览器中的 Favman 网页后，应用会自动退出并释放端口（告别信号后心跳停止 2 秒即退出，无需手动清理后台进程）；多标签页时会等所有标签关闭
- 首次运行时若 macOS 拦截对 `~/Library/Safari` 的访问，会弹出与原版 Favman 相同的「授权访问」文件夹窗口；选中 `~/Library/Safari` 点「授权」即可，只需一次（也可在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」中勾选）
- 完整界面与原生桥接均打包在 `.app` 内；本地模式不加载 SQLite，浏览器模式按需加载内置的 WASM 版 sql.js（约 686 KB），整体约 1.2 MB

从 GitHub 下载或 clone 后直接双击 `FavmanWeb.app`。若 macOS 提示「无法打开，因为来自身份不明的开发者」，右键点击 →「打开」，或执行 `xattr -dr com.apple.quarantine FavmanWeb.app` 后再双击。

如需修改源码后重新生成：`python3 build-single.py`（构建时需要 Xcode Command Line Tools 提供 `swiftc`，运行应用不需要）。

## 功能

- **默认只读取 Safari 收藏夹网页**（`Bookmarks.plist` 收藏夹栏，即起始页个人收藏），可在「收藏夹 / 全部缓存」间切换；不再混入只访问过一次的站点
- 左侧列出站点，支持搜索筛选、添加、删除、清理无图标残留
- 把图片拖到右侧拖放区，或直接拖到左侧站点上批量匹配替换
- 图标风格切换：`玻璃·小 (0)` / `透明·大 (1)` / `不透明·大 (2)` / `玻璃·大 (3)`
- **清晰度增强**：导入小图时渐进式放大（每步 ≤2×）+ USM 锐化，可选关 / 轻 / 中 / 强；也可对现有图标实时预览并一键锐化当前或全部偏糊图标（自动跳过已足够锐利的图标，批量前自动备份），对应 `transparency_analysis_result`
- 一键恢复默认图标、应用更改（重启 Safari）
- 导出 / 导入备份（浏览器模式导出为可直接覆盖的 `Touch Icons Cache.zip`）
- 从网站自动抓取 Apple Touch Icon / favicon（受站点 CORS 限制）
- **自适应完美图标**：自动检测四角不透明、在 Safari 起始页显示为矩形的满幅图标，重制为 180×180 透明连续圆角（squircle）图标并切换为「透明 · 大」风格；支持单个适配与一键批量适配
- **多图片格式**：支持 PNG / JPG / JPEG / WebP / SVG / ICO / GIF / BMP / AVIF / TIFF 等，自动等比缩放并转换为 Safari 所需的 180×180 PNG；批量拖放还能按文件名或书签标题匹配站点

## 运行模式说明

上方 `FavmanWeb.app` 已内置原生桥接；以下为源码开发或无 Swift 编译环境时的备选桥接实现（API 完全兼容，仅监听 `127.0.0.1`，不联网）：

### 1. 本地桥接（备选）

浏览器不能直接读写 `~/Library/Safari/Touch Icons Cache`，因此需要一个本机桥接服务。在终端运行：

```bash
cd FavmanWeb
node bridge/favman-bridge.js
# 或 python3 bridge/favman-bridge.py
```

然后打开 **http://127.0.0.1:8765/**，页面会自动连接本地缓存。

> Safari Technology Preview 用户：在命令后加 `--preview`

从 `file://` 直接打开 `index.html` 时，点击「连接本地 Safari」会自动尝试启动同端口桥接服务；若未生效，请手动运行上面的命令，并通过 `http://127.0.0.1:8765/` 访问。

桥接服务做的事与原生 Favman 的「Grant Access」一致：
- 读取 `TouchIconCacheSettings.db` 的 `cache_settings` 表与 `Images/<MD5(host)>.png`
- 写入图标时自动解锁/inode 锁定 `Images` 文件夹，防止 Safari 覆盖自定义图标
- 支持重启 Safari、恢复默认、清理孤立文件

### 2. 浏览器模式（纯前端，零安装）

直接用浏览器打开 `index.html`（或任意静态服务器）即可。内部用 `sql.js` 维护与 Safari 完全一致的 SQLite 表结构，用 `JSZip` 管理 `Images/`，数据保存在 IndexedDB。点击「导出备份」会得到：

```
Touch Icons Cache/
├── TouchIconCacheSettings.db
└── Images/
    └── <MD5(host)>.png
```

退出 Safari 后解压覆盖 `~/Library/Safari/`，再打开 Safari 起始页即可生效。

## 使用提示

- 图标推荐使用透明背景的 PNG / WebP / SVG，任意尺寸都会等比适配为 180×180 PNG 写入 Safari 缓存
- 修改图标前建议先完全退出 Safari，修改完成后点击「应用更改」重启 Safari 生效
- 若桥接提示 "table not ready"：完全退出 Safari，再打开并停留在起始页 `topsites://`，稍等几秒重试
- 修改图标后缓存文件夹会加锁；如需让 Safari 自行刷新图标，可在「恢复默认」中解锁并重建
- 资源目录：https://macosicons.com 、 https://icons8.com

## 文件结构

```
FavmanWeb/
├── index.html               # 界面
├── styles.css               # 样式
├── app.js                   # 核心逻辑（MD5 / sql.js / JSZip / 拖放 / 桥接）
├── vendor/                  # 离线依赖 sql.js + JSZip
├── bridge/
│   ├── FavmanBridge.swift   # 原生桥接源码（.app 实际使用）
│   ├── favman-bridge.js     # 本机桥接服务（Node 内置模块，备选）
│   └── favman-bridge.py     # 本机桥接服务（Python 标准库，备选）
├── start.command            # 双击一键启动
└── README.md
```
