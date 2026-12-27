# Capy 汉化工具 · 一键把 Capy 桌面端变成简体中文

> 适配 **Capy 0.13.2**（Windows x64）· Tauri 2 / WebView2 单文件版 · 纯本地运行 · 一键汉化 / 一键还原 · 带可视化 GUI

![概览](docs/screenshots/01-概览.png)

---

## 一、先说结论：Capy 有中文吗？有开源项目吗？

1. **Capy 本身没有中文设置。** Capy 0.13.2（Scrapybara, Inc.）只自带 `locales/en-US.pak`，界面渲染层（`resources/renderer`）里也没有任何 i18n 框架（没有 i18next / react-intl / 语言切换逻辑），所以设置里找不到语言选项，只能通过修改界面层来做汉化。
2. **GitHub 上有两个社区开源汉化项目，但都不适配 0.13.2，也不是图形化工具：**
   - [`wusudewu/capy-zh-patch`](https://github.com/wusudewu/capy-zh-patch)：PowerShell 补丁，通过改写 `_shell.html` 挂载运行时 DOM 汉化脚本；README 写明仅适配 Capy **0.10.0 / 0.9.2**，其他版本会拒绝安装。
   - [`ljm130906/capy-desktop-zh-cn`](https://github.com/ljm130906/capy-desktop-zh-cn)：改自 [`j5tv9nfzhn-hue/capy-desktop-zh-cn`](https://github.com/j5tv9nfzhn-hue/capy-desktop-zh-cn)，有词表与运行时注入，但适配的是 **0.12.0**，且为脚本 / 命令行工程。
   - 没有找到面向 **0.13.2**、带美观 GUI、支持自定义词典与一键还原的现成项目。
3. **因此本仓库直接交付了一个成品软件：`capy-zh-tauri.exe`** —— 一键汉化、一键还原、词典管理、Capy 更新后一键重新应用，全部在图形界面里完成。

---

## 二、成品在哪 & 怎么用

| 交付物 | 路径 |
| --- | --- |
| **免安装成品（直接下载）** | [Releases · v1.2.0](https://github.com/Li7ky/capy-zh-tauri/releases/latest) → `capy-zh-tauri-v1.2.0-win-x64.exe`（约 6 MB，单文件） |
| 本地构建产物 | `capy-zh-tauri\src-tauri\target\release\capy-zh-tauri.exe` |
| 源代码工程 | `capy-zh-tauri\`（Rust / Tauri 2 后端 + 原生 HTML/CSS/JS 界面 + 词典构建脚本） |
| 界面截图 | `docs\screenshots\` |

> 成品依赖系统自带的 WebView2 运行时（Windows 10/11 默认已安装），不需要 Node.js 或 Electron 运行时。

### 三步上手

1. 双击 **`capy-zh-tauri.exe`**。
2. 工具会自动检测 Capy 安装目录（默认 `%LOCALAPPDATA%\Programs\Capy`）。点击 **「一键汉化」**。
3. 工具会自动关闭正在运行的 Capy、备份原版界面脚本、写入中文运行时并重新启动 Capy —— 界面立刻变成中文。

### 界面预览

| 词典管理 | 设置 | 帮助与原理 |
| --- | --- | --- |
| ![词典](docs/screenshots/02-词典管理.png) | ![设置](docs/screenshots/03-设置.png) | ![帮助](docs/screenshots/04-帮助与原理.png) |

暗色主题（"夜校"变体）：

![暗色概览](docs/screenshots/06-暗色概览.png)

汉化后的 Capy 实际效果：

![Capy 中文界面](docs/screenshots/05-Capy中文界面.png)

---

## 三、功能清单

- **概览**：实时显示 Capy 版本、安装目录、运行状态与汉化状态（未检测到 / 未汉化 / 已汉化 / 需要重新应用 / 词典有更新 / 汉化已失效 / 已还原）；右上角印章随状态变化；「译文样张」从内置词典取真实条目做中英对照；四栏统计（词典词条 / 匹配规则 / 原版备份 / 最近应用）；一键汉化 / 重新应用 / 还原原版 / 启动或退出 Capy；带进度条与操作日志。
- **词典管理**：内置 **9194 条词条 + 297 条动态匹配规则**（数量 / 相对时间 / 筛选条件 / 探索目录动态文案等）；支持搜索、按「人工精校 / 机器翻译 / 自定义」筛选、分页浏览、新增 / 编辑 / 删除自定义词条；支持行内编辑、批量删除、JSON / CSV 导入导出（CSV 带 UTF-8 BOM）。
- **设置**：自动检测或手动指定 Capy 安装目录；三个开关（汉化后自动启动 Capy / 还原后自动启动 Capy / 操作前自动关闭 Capy）；界面主题（跟随系统 / 亮色 / 暗色）；数据目录、原版备份目录、安装目录与日志路径支持一键复制或打开；导出运行日志。
- **日志**：操作日志落盘到 `%APPDATA%\Capy汉化工具\logs\app.log`，超过 2MB 自动轮转，重启后仍可查看最近记录。
- **帮助与原理**：内置机制说明与常见问题。
- **更新自愈**：Capy 自动更新后界面脚本被覆盖，工具会识别版本变化并提示「重新应用」，不需要重新配置；旧版本原版备份按版本保留。
- **零网络依赖**：运行时不联网、不上传任何数据、不读取账号凭据；仅操作本机 `resources/renderer/acquisition.v1.js` 一个文件。

---

## 四、汉化原理（安全、可逆）

1. **注入点**：Capy 桌面端每个窗口加载的本地壳页面 `_shell.html` 会引入同源脚本 `resources/renderer/acquisition.v1.js`。工具只在该文件末尾追加一段带标记的「中文运行时」：
   `/* CAPY-ZH-CN:START ... */ ... /* CAPY-ZH-CN:END */`。
2. **运行方式**：运行时在页面渲染前启动，用 `MutationObserver` 监听 DOM，把界面上的英文文本节点、`placeholder`、`aria-label`、`title`、`alt` 以及 `document.title` 按词典替换为简体中文。
3. **不改业务逻辑**：不修改 `app.asar`、不替换任何应用代码、不拦截网络请求；只做「可见文案 → 中文译文」的映射。
4. **不误伤内容**：Markdown 正文（`[data-markdown-block]` 等）、代码块（`code/pre/kbd`）、终端、输入框与可编辑区域（`contenteditable`）、聊天消息、品牌名（Capy / GitHub / Slack / Vercel / Figma 等）与专有名词保持原样。
5. **备份与校验**：
   - 首次汉化某个 Capy 版本时，原始 `acquisition.v1.js` 会按版本备份到 `%APPDATA%\Capy汉化工具\backups\acquisition-<版本>.js`，并记录 SHA-256（同名 `.json` 元数据）。
   - 写入采用「临时文件 + 覆盖」并回读做 SHA-256 校验；校验失败会报错提示。
   - 「还原原版」会用备份覆盖回去并校验，还原后文件与官方原版字节级一致。
6. **词典构成**：
   - **人工精校 4563 条**：导航、设置、按钮、状态、错误提示、空状态、时间/数量规则等高频界面文案（如 New thread → 新建会话、Threads → 会话、Explore → 探索、Drive → 云盘），以及**探索（Explore）目录全量汉化**：398 张卡片的名称（品牌/产品名保留英文）与描述、1167 条技能短描述、176 条 starter、140 组自动化名称与用途、18 条前置条件、14 组安装表单、6 条主题描述、探索页与插件详情/添加页 UI 文案、插件读取警告等。
   - **机器翻译 4631 条**：覆盖其余页面与长尾提示；翻译后统一做了术语纠偏（如话题/线程 → 会话、积分 → 点数、卡比/卡皮 → Capy 等），并清理了代码片段等噪声词条。
   - **探索上下文词典 6 条**：只在 `/explore` 路由下优先命中，用来解决与全局词义冲突的探索词条（`Box` / `Port` 品牌名、分页 `Previous` / `Next`、MCP 服务器 `Runs`、PayPal 环境 `Live`）；离开探索页后仍按全局词义翻译。
   - **自定义词条**：保存在 `%APPDATA%\Capy汉化工具\overrides.json`，重新应用后生效；支持覆盖内置译文。

---

## 五、Capy 更新后怎么办？

Capy 自动更新会替换 `resources/renderer`，注入的运行时随之消失。打开本工具：

- 状态会变成「**Capy 已更新，汉化已失效**」或「**Capy 已更新，需要重新应用**」；
- 点击 **「重新应用」** 即可（会自动为当前版本重新备份原版并写入最新词典），然后自动重启 Capy。

---

## 六、常见问题

**Q：双击 exe 提示「Windows 已保护你的电脑」怎么办？**
A：本工具暂无代码签名证书，SmartScreen 会把未签名程序标记为「未知发布者」。点击「更多信息」→「仍要运行」即可；文件只做本机界面文案替换，不会联网或读取账号数据。

**Q：点了一键汉化但界面没变？**
A：确认 Capy 已完全退出（含系统托盘）再重新打开；或点概览页的「退出 Capy」后点「启动 Capy」。若仍无效，查看「最近操作」日志里的错误提示。

**Q：会不会影响我的登录、会话、项目数据？**
A：不会。工具只改 `resources/renderer/acquisition.v1.js` 这一个界面脚本，不碰 `app.asar`、用户数据目录与网络请求。

**Q：还原后和官方原版完全一样吗？**
A：是。备份的是注入前的原始文件；还原时会用备份覆盖并做哈希校验。

**Q：某些词没翻译或翻译不自然？**
A：在「词典管理」里搜索该英文原文（需与界面文本完全一致，区分大小写与标点），点「新增词条」或编辑；保存后回概览点「重新应用」。

**Q：为什么品牌名 / 聊天内容 / 代码没有被翻译？**
A：这是有意设计的：品牌名、专有名词与用户内容保持原样，避免误伤正文与代码。

**Q：卸载工具会影响 Capy 吗？**
A：先点「还原原版」再删除工具目录即可；工具本身不写注册表、不设开机自启。

---

## 七、工程结构与二次开发

```
capy汉化/
├─ README.md
├─ CONTRIBUTING.md
├─ docs/screenshots/                 界面与效果截图
├─ docs/RELEASE_NOTES.md             发版说明模板与 v1.2.0 变更记录
└─ capy-zh-tauri/                    Tauri 2 工程（唯一实现）
   ├─ package.json                   @tauri-apps/cli 与词典脚本入口
   ├─ src/                           前端（原生 HTML / CSS / JS，无框架）
   │  ├─ index.html                  界面结构
   │  ├─ styles.css                  "校样纸"设计系统（亮 / 暗 token）
   │  ├─ app.js                      状态渲染、词典、导入导出、弹窗、Toast
   │  ├─ bridge.js                   window.capyTool → Tauri invoke 桥
   │  └─ logo.png
   ├─ scripts/dict/                  词典源与构建 / 体检 / 审计脚本
   │  ├─ manual-core.json            人工精校核心词典
   │  ├─ manual-extra.json           补充精校词典
   │  ├─ manual-fixes.json           修正与高频补充
   │  ├─ explore-zh.json             探索目录全量汉化（卡片 / 技能 / starter / 自动化 / UI）
   │  ├─ explore-overrides.json      探索页上下文词条（Box / Port / Previous / Next / Runs / Live）
   │  ├─ rules.json                  动态匹配规则
   │  ├─ mt-cache.json               机器翻译缓存（可复现构建）
   │  ├─ build-dict.cjs              合并词典并做术语统一 → src-tauri/dict/zh-CN.json
   │  ├─ check-dict.cjs              词典体检（术语 / 空白 / 混排 / 重复键）
   │  ├─ audit.cjs                   覆盖率审计（扫描 Capy 渲染层字面量）
   │  └─ terms.cjs / check-rules.cjs / fix-manual.cjs
   ├─ tests/dict-integrity.test.cjs  词典完整性测试（node:test）
   └─ src-tauri/                     Rust 后端
      ├─ Cargo.toml
      ├─ tauri.conf.json             窗口 1180×780（最小 1000×680）、无边框、CSP
      ├─ capabilities/default.json   窗口控制权限
      ├─ dict/zh-CN.json             构建产物：词条 + 规则 + 元数据
      ├─ translator.template.js      注入到 Capy 的中文运行时（DOM 翻译器）
      ├─ icons/                      icon.ico / icon.png
      └─ src/
         ├─ main.rs                  命令注册、窗口、日志、文件对话框、设置
         ├─ capy.rs                  检测 / 备份 / 汉化 / 还原 / 启动关闭 Capy
         ├─ dictionary.rs            词典合并、搜索、自定义覆盖
         └─ runtime.rs               把词典注入运行时模板
```

常用命令：

```powershell
# 构建成品（本机离线构建，约 2.5 分钟，LTO）
cd capy-zh-tauri\src-tauri
cargo build --release --offline
# 产物：src-tauri\target\release\capy-zh-tauri.exe

# 词典工程（在 capy-zh-tauri 目录执行，只需 Node.js）
npm run dict:build     # 重新构建 src-tauri/dict/zh-CN.json
npm run dict:check     # 词典体检
npm run dict:audit     # 词典覆盖率审计
npm run dict:rules     # 规则用例检查
npm test               # 词典完整性测试（node:test）
```

> 也可以 `cd capy-zh-tauri && npm run build` 走 Tauri CLI 打包（需要 `@tauri-apps/cli` 与网络）；Release 里的 exe 是用上面的 `cargo build --release --offline` 直接构建的。

---

## 八、已验证项

- **构建与启动**：`cargo build --release --offline` 成功，`capy-zh-tauri.exe`（6,091,264 字节）启动 5 秒存活后正常退出；运行 13 秒（覆盖多次状态轮询）无任何控制台窗口弹出（`tasklist` / `taskkill` / `powershell` 均带 `CREATE_NO_WINDOW`）。
- **后端单元测试**：`cargo test --offline` 13 项全部通过（运行时注入 / 剥离 / 元数据解析、词典搜索分页 / 覆盖持久化 / 批量汇总 / 旧版哈希兼容、版本归一、原子写入）。
- **界面回归**（Chromium 离屏渲染预览工程，5 组数据 × 1180 / 1000 / 1920 / 200% 缩放 × 亮暗主题）：无页面级横向溢出、无屏外元素、无无 `title` 的截断；仅剩预期内滚动容器（导出 JSON 预览、200% 缩放下 `min-width: 560px` 的表格、长路径输入框）。
- **交互流程**：一键汉化 / 还原确认 / 启动与退出 Capy / 搜索 / 筛选 / 分页 / 新增 / 编辑 / 删除 / 行内编辑 / 批量删除 / 导入预览与保存 / 导出 JSON·CSV / 目录保存与自动检测 / 开关 / 主题切换 / 复制路径 / 导出日志 / 帮助页，全部走通。
- **数值与转义**：HTML 转义、千分位、无效日期守卫、1000 行导入解析（22ms）、长确认文案弹窗内滚动均通过。
- **动效规范**：`transition: all` 计数 0、`@starting-style` 与 `prefers-reduced-motion` 生效、按钮按下 `scale(0.97)`、进度条 `scaleX` linear。
- **词典工程**：`dict:check` 结论 `PASS`；`dict:build` 重建产物与仓库内 `zh-CN.json` 字节一致（MD5 `5119ba14…`）；`npm test` 13 项全部通过；`check-rules` 297 条规则 / 207 正例 / 58 反例全部通过。
- **汉化 / 还原逻辑**：按版本备份 + 追加运行时 + SHA-256 回读校验 + 还原覆盖校验；在 Capy 0.13.2 上实测：`acquisition.v1.js` 已由本工具写入 runtime v1.2.0（9194 条词条 + 6 条探索上下文词条 + 297 条规则），备份 SHA-256 与官方原版一致（`45e808d4…eeda19`）。
- **旧版迁移**：兼容 Electron 版 `state.json` 的 `dictHash` 算法，升级后不会误报「词典已更新」。

---

*非官方本地化工具，与 Scrapybara, Inc. 无关；所有处理均在本机完成。*
