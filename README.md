# Capy 汉化工具 · 一键把 Capy 桌面端变成简体中文

> 适配 **Capy 0.13.2**（Windows x64 / Electron）· 纯本地运行 · 一键汉化 / 一键还原 · 带可视化 GUI

![概览](docs/screenshots/01-概览.png)

---

## 一、先说结论：Capy 有中文吗？有开源项目吗？

1. **Capy 本身没有中文设置。** 本机安装的 Capy 0.13.2（Scrapybara, Inc.）只自带 `locales/en-US.pak`，界面渲染层（`resources/renderer`）里也没有任何 i18n 框架（没有 i18next / react-intl / 语言切换逻辑），所以设置里找不到语言选项，只能通过修改界面层来做汉化。
2. **GitHub 上有两个社区开源汉化项目，但都不适配 0.13.2，也不是图形化工具：**
   - [`wusudewu/capy-zh-patch`](https://github.com/wusudewu/capy-zh-patch)：PowerShell 补丁，通过改写 `_shell.html` 挂载运行时 DOM 汉化脚本；README 写明仅适配 Capy **0.10.0 / 0.9.2**，其他版本会拒绝安装。
   - [`ljm130906/capy-desktop-zh-cn`](https://github.com/ljm130906/capy-desktop-zh-cn)：改自 [`j5tv9nfzhn-hue/capy-desktop-zh-cn`](https://github.com/j5tv9nfzhn-hue/capy-desktop-zh-cn)，有词表与运行时注入，但适配的是 **0.12.0**，且为脚本 / 命令行工程。
   - 没有找到面向 **0.13.2**、带美观 GUI、支持自定义词典与一键还原的现成项目。
3. **因此本仓库直接交付了一个成品软件：`Capy汉化工具.exe`** —— 一键汉化、一键还原、词典管理、Capy 更新后一键重新应用，全部在图形界面里完成。

---

## 二、成品在哪 & 怎么用

| 交付物 | 路径 |
| --- | --- |
| **免安装成品（直接运行）** | `release\Capy汉化工具\Capy汉化工具.exe` |
| **压缩包（可发给别人）** | `release\Capy汉化工具-v1.0.0-win-x64.zip` |
| 源代码工程 | `Capy汉化工具\`（Electron 主进程 + 原生 HTML/CSS/JS 界面 + 词典构建脚本） |
| 界面截图 | `docs\screenshots\` |

### 三步上手

1. 解压 `Capy汉化工具-v1.0.0-win-x64.zip`，双击 **`Capy汉化工具.exe`**。
2. 工具会自动检测 Capy 安装目录（默认 `%LOCALAPPDATA%\Programs\Capy`）。点击 **「一键汉化」**。
3. 工具会自动关闭正在运行的 Capy、备份原版界面脚本、写入中文运行时并重新启动 Capy —— 界面立刻变成中文。

> 当前这台电脑上已经完成最终汉化（Capy 0.13.2，5876 条词条 / 99 条匹配规则），直接打开 Capy 就是中文界面。

### 界面预览

| 词典管理 | 设置 | 帮助与原理 |
| --- | --- | --- |
| ![词典](docs/screenshots/02-词典管理.png) | ![设置](docs/screenshots/03-设置.png) | ![帮助](docs/screenshots/04-帮助与原理.png) |

汉化后的 Capy 实际效果：

![Capy 中文界面](docs/screenshots/05-Capy中文界面.png)

---

## 三、功能清单

- **概览**：实时显示 Capy 版本、安装目录、运行状态与汉化状态（未汉化 / 已汉化 / Capy 已更新需要重新应用 / 词典有更新可重新应用 / 已还原）；一键汉化 / 重新应用 / 还原原版 / 启动或退出 Capy；带进度条与操作日志。
- **词典管理**：内置 **5876 条词条 + 99 条动态匹配规则**（数量 / 相对时间 / 筛选条件等）；支持搜索、按「人工精校 / 机器翻译 / 自定义」筛选、分页浏览、新增 / 编辑 / 删除自定义词条。
- **设置**：自动检测或手动指定 Capy 安装目录；三个开关（汉化后自动启动 Capy / 还原后自动启动 Capy / 操作前自动关闭 Capy）；打开数据目录与原版备份目录。
- **帮助与原理**：内置机制说明与常见问题。
- **更新自愈**：Capy 自动更新后界面脚本被覆盖，工具会识别版本变化并提示「重新应用」，不需要重新配置；旧版本原版备份按版本保留。
- **零网络依赖**：运行时不联网、不上传任何数据、不读取账号凭据；仅操作本机 `resources/renderer/acquisition.v1.js` 一个文件。

---

## 四、汉化原理（安全、可逆）

1. **注入点**：Capy 桌面端每个窗口加载的本地壳页面 `_shell.html` 会引入同源脚本 `resources/renderer/acquisition.v1.js`。工具只在该文件末尾追加一段带标记的「中文运行时」：
   `/* CAPY-ZH-CN:START ... */ ... /* CAPY-ZH-CN:END */`。
2. **运行方式**：运行时在页面渲染前启动，用 `MutationObserver` 监听 DOM，把界面上的英文文本节点、`placeholder`、`aria-label`、`title`、`alt` 以及 `document.title` 按词典替换为简体中文。
3. **不改业务逻辑**：不修改 `app.asar`、不替换任何应用代码、不拦截网络请求；只做「可见文案 → 中文译文」的映射。
4. **不误伤内容**：Markdown 正文（`[data-markdown-block]` 等）、代码块（`code/pre/kbd`）、终端、输入框与可编辑区域（`contenteditable`）、聊天消息、模型名称、品牌名（Capy / GitHub / Claude / DeepSeek / Vercel 等）保持原样。
5. **备份与校验**：
   - 首次汉化某个 Capy 版本时，原始 `acquisition.v1.js` 会按版本备份到 `%APPDATA%\Capy汉化工具\backups\acquisition-<版本>.js`，并记录 SHA-256。
   - 写入采用「临时文件 + 覆盖」并回读做 SHA-256 校验；校验失败会报错提示。
   - 「还原原版」会用备份覆盖回去并校验，已实测还原后文件与官方原版 **字节级一致**（SHA-256 `45e808d4…eeda19`，212328 字节）。
6. **词典构成**：
   - **人工精校 1214 条**：导航、设置、按钮、状态、错误提示、空状态、时间/数量规则等高频界面文案（如 New thread → 新建会话、Threads → 会话、Captain → 队长、Credits → 点数）。
   - **机器翻译 4662 条**：覆盖其余页面与长尾提示；翻译后统一做了术语纠偏（线程/话题 → 会话、积分 → 点数、卡比/卡皮 → Capy、船长 → 队长、模型名保持英文等），并清理了代码片段等噪声词条。
   - **自定义词条**：保存在 `%APPDATA%\Capy汉化工具\overrides.json`，重新应用后生效；支持覆盖内置译文。

---

## 五、Capy 更新后怎么办？

Capy 自动更新会替换 `resources/renderer`，注入的运行时随之消失。打开本工具：

- 状态会变成「**Capy 已更新，汉化已失效**」或「**Capy 已更新，需要重新应用**」；
- 点击 **「重新应用」** 即可（会自动为当前版本重新备份原版并写入最新词典），然后自动重启 Capy。

---

## 六、常见问题

**Q：点了一键汉化但界面没变？**
A：确认 Capy 已完全退出（含系统托盘）再重新打开；或点概览页的「退出 Capy」后点「启动 Capy」。若仍无效，查看「最近操作」日志里的错误提示。

**Q：会不会影响我的登录、会话、项目数据？**
A：不会。工具只改 `resources/renderer/acquisition.v1.js` 这一个界面脚本，不碰 `app.asar`、用户数据目录与网络请求。

**Q：还原后和官方原版完全一样吗？**
A：是。备份的是注入前的原始文件；还原时会用备份覆盖并做哈希校验。已实测还原后 SHA-256 与官方原版一致。

**Q：某些词没翻译或翻译不自然？**
A：在「词典管理」里搜索该英文原文（需与界面文本完全一致，区分大小写与标点），点「新增词条」或编辑；保存后回概览点「重新应用」。

**Q：为什么模型名 / 聊天内容 / 代码没有被翻译？**
A：这是有意设计的：模型名、品牌名与用户内容保持原样，避免误伤正文与代码。

**Q：卸载工具会影响 Capy 吗？**
A：先点「还原原版」再删除工具目录即可；工具本身不写注册表、不设开机自启。

---

## 七、工程结构与二次开发

```
capy汉化/
├─ README.md
├─ docs/screenshots/                 界面与效果截图
├─ release/
│  ├─ Capy汉化工具/                 免安装成品目录（Capy汉化工具.exe）
│  └─ Capy汉化工具-v1.0.0-win-x64.zip
└─ Capy汉化工具/                    源代码工程
   ├─ package.json
   ├─ src/
   │  ├─ main.cjs                    Electron 主进程（窗口 + IPC + 日志）
   │  ├─ preload.cjs                 contextBridge 安全桥
   │  ├─ core/
   │  │  ├─ capy.cjs                 检测 / 备份 / 汉化 / 还原 / 启动关闭 Capy
   │  │  ├─ dictionary.cjs           词典合并、搜索、自定义覆盖
   │  │  └─ runtime.cjs              把词典注入运行时模板
   │  ├─ runtime/translator.template.js  注入到 Capy 的中文运行时（DOM 翻译器）
   │  ├─ dict/zh-CN.json             构建产物：词条 + 规则 + 元数据
   │  ├─ renderer/                   index.html / styles.css / app.js / logo.svg
   │  └─ assets/                     icon.png / icon.ico
   └─ scripts/
      ├─ dict/manual-core.json      人工精校核心词典
      ├─ dict/manual-extra.json     补充精校词典
      ├─ dict/manual-fixes.json     修正与高频补充
      ├─ dict/rules.json            动态匹配规则
      ├─ dict/mt-cache.json         机器翻译缓存（可复现构建）
      ├─ dict/build-dict.cjs        合并词典并做术语统一 → src/dict/zh-CN.json
      ├─ make-icons.cjs             由 logo.svg 生成 png / ico
      └─ pack-manual.mjs            复制 Electron 运行时 + resedit 写图标/版本信息 → release
```

常用命令（在 `Capy汉化工具` 目录执行，需 Node.js ≥ 20 且已 `npm install`）：

```powershell
npm start              # 开发模式启动 GUI
npm run dict:build     # 重新构建 src/dict/zh-CN.json
npm run icons          # 重新生成图标
npm run pack           # 重新生成 release/Capy汉化工具 成品目录
```

> 打包说明：本环境里 `@electron/packager` 自带的解压步骤会卡住，所以 `pack-manual.mjs` 直接复制已解压的 `node_modules/electron/dist`，再把应用放进 `resources/app`，并用 `resedit` 写入图标与版本信息；不需要联网下载。

---

## 八、已验证项（本次交付的实测结果）

- 成品 GUI（`release\Capy汉化工具\Capy汉化工具.exe`）启动正常，图标 / 产品名 / 版本信息已写入 EXE。
- 一键汉化：关闭正在运行的 Capy → 创建原版备份（212328 字节，SHA-256 `45e808d4…eeda19`）→ 写入 5876 条词条 + 99 条规则 → 校验通过 → 自动启动 Capy；Capy 启动后 `window.__capyZh` 已激活，页面 `lang=zh-CN`，侧边栏 / 设置 / 探索 / 新建会话等页面均显示中文。
- 一键还原：还原后 `acquisition.v1.js` 为 212328 字节，SHA-256 与官方原版一致；状态回到「未汉化」。
- 还原后再次「一键汉化」：状态回到「已汉化」，Capy 重启为中文界面。
- 词典管理：新增自定义词条、搜索、编辑弹窗、删除流程均通过；自定义词条写入本机 `overrides.json`，重新应用后进入运行时。
- 设置页：自动检测 / 手动保存安装目录、三个开关持久化、打开数据/备份目录按钮均正常。
- 进程退出与重新启动：工具关闭的是 `Capy.exe` 全部进程（含子进程与托盘），重启后页面标题为中文（如「探索 | Capy」）。

---

*非官方本地化工具，与 Scrapybara, Inc. 无关；所有处理均在本机完成。*
