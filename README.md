# Capy 汉化工具 · 一键把 Capy 桌面端变成简体中文

![概览](docs/screenshots/01-概览.png)

---

## 为什么需要它

Capy 没有内置中文（只带 `en-US` 语言包，界面层无 i18n 框架）；GitHub 上仅有的两个社区汉化项目分别只适配 0.10.0 / 0.12.0 且都是命令行脚本，没有适配 0.13.2 的图形化成品。因此本仓库直接交付成品软件。

## 下载与使用

| 交付物 | 说明 |
| --- | --- |
| **成品 exe** | [Releases · v1.2.0](https://github.com/Li7ky/capy-zh-tauri/releases/latest) → `capy-zh-tauri-v1.2.0-win-x64.exe`（约 6 MB，免安装单文件） |
| 源码 | `capy-zh-tauri/`（Rust / Tauri 2 后端 + 原生 HTML/CSS/JS 前端 + 词典构建脚本） |

依赖系统自带 WebView2（Win10/11 默认已装），不需要 Node.js 或 Electron。

**三步上手**：双击 exe → 自动检测 Capy 目录（默认 `%LOCALAPPDATA%\Programs\Capy`）→ 点「一键汉化」，工具自动关闭并重启 Capy，界面即变中文。

| 词典管理 | 设置 | 帮助 |
| --- | --- | --- |
| ![词典](docs/screenshots/02-词典管理.png) | ![设置](docs/screenshots/03-设置.png) | ![帮助](docs/screenshots/04-帮助与原理.png) |

暗色主题：

![暗色概览](docs/screenshots/06-暗色概览.png)

## 功能

- **概览**：Capy 版本 / 运行状态 / 汉化状态实时检测（含「Capy 更新后需重新应用」自愈提示）；一键汉化 / 重新应用 / 还原原版 / 启停 Capy；进度条 + 操作日志。
- **词典管理**：内置 **9194 条词条 + 297 条动态匹配规则**（数量、相对时间、筛选条件、探索目录动态文案）；搜索、按来源筛选、分页、新增 / 编辑 / 删除自定义词条、JSON / CSV 导入导出。
- **设置**：安装目录自动检测或手动指定；三个自动化开关；亮 / 暗 / 跟随系统主题；日志导出。
- **零网络依赖**：不联网、不上传数据、不读账号凭据；仅改本机 `resources/renderer/acquisition.v1.js` 一个文件。

## 原理（安全、可逆）

1. 在 Capy 界面脚本 `acquisition.v1.js` 末尾追加带标记的中文运行时（`/* CAPY-ZH-CN:START … END */`），页面加载时即生效。
2. 运行时用 `MutationObserver` 监听 DOM，把英文文本节点、`placeholder`、`aria-label`、`title`、`alt`、`document.title` 按词典替换为中文；覆盖 Shadow DOM 与同源 iframe。
3. **不误伤**：Markdown 正文、代码块、终端、输入框、聊天消息、品牌名与专有名词保持原样。
4. **备份可还原**：原版脚本按 Capy 版本备份并记 SHA-256；写入走「临时文件 + 原子替换 + 回读校验」，失败自动回滚；「还原原版」后与官方字节级一致。
5. 词典 = 人工精校 4563 条 + 机器翻译 4631 条 + 探索上下文 6 条 + 用户自定义覆盖（`%APPDATA%\Capy汉化工具\overrides.json`）。

## Capy 更新后

自动更新会覆盖界面脚本、汉化失效。打开工具点「重新应用」即可，会自动为新版本重新备份并写入最新词典；旧版本备份按版本保留。

## 常见问题

- **SmartScreen 拦截？** 未签名程序属预期：更多信息 → 仍要运行。本工具只做本机文案替换。
- **汉化后没变化？** 完全退出 Capy（含托盘）再打开；仍无效看「最近操作」日志。
- **影响登录 / 会话 / 项目数据吗？** 不会——不碰 `app.asar`、用户数据目录与网络请求。
- **某词没翻译 / 翻译不自然？** 词典管理里搜英文原文（与界面完全一致）→ 新增或编辑词条 → 重新应用。
- **品牌名 / 聊天 / 代码为什么不翻？** 有意设计：用户内容与专有名词保持原样，防误伤。
- **卸载？** 先点「还原原版」再删工具目录即可；不写注册表、不自启。

## 二次开发

```
capy-zh-tauri/
├─ src/               前端（原生 HTML/CSS/JS，无框架）：index.html / styles.css / app.js / bridge.js
├─ scripts/dict/      词典源（manual-*.json 人工、mt-cache.json 机翻缓存、rules.json 动态规则）+ 构建/体检/审计脚本
├─ tests/             词典完整性测试（node:test）
└─ src-tauri/         Rust 后端：main.rs(命令) capy.rs(检测/备份/汉化/还原) dictionary.rs runtime.rs
                      translator.template.js 注入运行时 · dict/zh-CN.json 构建产物
```

```powershell
cd capy-zh-tauri\src-tauri; cargo build --release --offline   # 出 exe（约 2.5 分钟）
cd capy-zh-tauri; npm run dict:build && npm run dict:check && npm test   # 词典重建 + 体检 + 测试
```

发版流程与变更记录见 [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md)；贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 已验证

Release exe 实测：`cargo test` 13 项 + `node:test` 13 项全过；词典构建字节级可复现（MD5 `5119ba14…`）；在 Capy 0.13.2 实测汉化 / 还原闭环，备份 SHA-256 与官方原版一致。

---

*非官方本地化工具，与 Scrapybara, Inc. 无关；所有处理均在本机完成。*
