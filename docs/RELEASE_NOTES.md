# 发版说明（Release Notes）

> 本文件同时是发版 checklist 与 GitHub Release 正文模板。发版前对照逐项核对，发布时把对应版本段落粘贴到 Release 页面。

## 发版 Checklist

- [ ] 版本号三处一致：`package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json`（`package-lock.json`、`Cargo.lock` 由工具链同步）
- [ ] 前端展示版本同步：`src/index.html`（工具版本、帮助页脚）、`src/app.js`（兜底版本号）
- [ ] 词典构建可复现：`npm run dict:build` 连跑两次产物 MD5 一致
- [ ] 词典体检通过：`npm run dict:check` 结论 PASS
- [ ] 测试全绿：`npm test`（node:test）+ `cargo test --offline`（src-tauri 目录）
- [ ] 重编成品：`cd src-tauri && cargo build --release --offline`，确认 exe 内版本号为新版本
- [ ] 提交代码并打 tag：`git tag vX.Y.Z`
- [ ] GitHub Release 上传 `capy-cn-vX.Y.Z-win-x64.exe`，正文粘贴下方对应版本段落

## v3.1.0（当前）

**GitHub Star 引导改版 · 适配 Capy 0.14.1 · 词典 10,994 条 · 运行时 v3.0.0**

### 新增

- **页眉红笔批注**：在「已汉化」印章旁加了一颗手绘朱红星 + 楷体批注「如果好用，去 GitHub 点一颗星」。悬停时星被朱红填满、下划线加粗；点击在系统浏览器打开仓库；悬停右上角出现 ×，点了记住不再显示（`capy-star-dismissed-v3`）。四个页面共用页眉，所以每页都在，但不占一行、不推内容
- **`open_url` 命令**：Tauri 侧新增 `open_url`，只放行本项目仓库地址（`https://github.com/Li7ky/capy-cn` 及其子路径），用 `cmd /C start` 以无窗口方式拉起系统浏览器

### 改进

- 移除顶部 76px 通栏 Star 横幅（原公告条把首屏内容往下推了一截）；顶栏 Star 按钮与帮助页「GitHub 仓库」链接保留，三处入口分工：页眉批注负责被看见，顶栏按钮负责随时能找到，帮助页负责想找的时候找得到
- 界面不显示 GitHub 地址，只保留「去 GitHub 点一颗星」的文案

### 说明

- 覆盖安装 `capy-cn.exe` 即可；Capy 自动更新后界面脚本被覆盖，打开本工具点「重新应用」即可恢复汉化
- 未做代码签名，SmartScreen 提示「未知发布者」属预期：更多信息 → 仍要运行

---

## v3.0.0

**品牌定名「Capy CN」· 适配 Capy 0.14.1 · 词典 10,994 条 · 运行时 v3.0.0**

### 破坏性变更

- **软件更名**：「译屿」→「Capy CN」；窗口标题、exe（`capy-cn.exe`）、数据目录（`%APPDATA%\Capy CN`）、npm/cargo 包名、tauri identifier 全部更换；GitHub 仓库同步更名 `capy-cn`
- **注入标记更换**：`YIYU-ZH:START/END` → `CAPY-CN-ZH:START/END`；运行时全局 `__yiyuZh` → `__capyCn`（保留 `__yiyuZh` / `__capyZh` 双兼容别名）
- **数据目录迁移**：首次启动自动把旧目录（优先「译屿」v2.x，其次「Capy汉化工具」v1.x）的设置 / 状态 / 词条覆盖 / 备份 / 日志迁到 `Capy CN`，用户无感

### 兼容保证（三代标记全认）

- `CAPY-CN-ZH`（v3）/ `YIYU-ZH`（v2）/ `CAPY-ZH-CN`（v1）三种注入块均被识别为「已汉化」、可正常还原、元数据可解析
- 历史临时文件 `.capycn.*` / `.yiyu.*` / `.capyzh.*` 崩溃残留全部纳入清理 / 恢复
- 自定义词条、设置、备份全部随迁移保留

### 说明

- 建议直接覆盖安装 `capy-cn.exe`：打开后点「重新应用」即可换用新标记的运行时
- Capy 自动更新后界面脚本被覆盖，打开本工具点「重新应用」即可恢复汉化

---

## v2.0.0

**品牌更名「Capy汉化工具」→「译屿」· 适配 Capy 0.14.1 · 词典 10,994 条 · 运行时 v2.0.0**

### 破坏性变更

- **软件更名**：窗口标题、exe（`yiyu.exe`）、数据目录（`%APPDATA%\译屿`）、npm/cargo 包名、tauri identifier 全部更换；GitHub 仓库同步更名 `capy-yiyu`
- **注入标记更换**：`CAPY-ZH-CN:START/END` → `YIYU-ZH:START/END`；运行时全局 `__capyZh` → `__yiyuZh`（保留 `__capyZh` 兼容别名）
- **数据目录迁移**：首次启动自动把旧目录 `Capy汉化工具` 的设置 / 状态 / 词条覆盖 / 备份 / 日志迁到 `译屿`，用户无感

### 兼容保证

- 旧版注入块（`CAPY-ZH-CN` 标记）仍被识别为「已汉化」、可正常还原、元数据可解析
- v1.x 崩溃残留的 `.capyzh.tmp` / `.capyzh.bak` 临时文件仍会被清理 / 恢复
- 自定义词条、设置、备份全部随迁移保留

### 说明

- 建议老用户直接覆盖安装 `yiyu.exe`：打开后点「重新应用」即可换用新标记的运行时
- Capy 自动更新后界面脚本被覆盖，打开本工具点「重新应用」即可恢复汉化

---

## v1.3.0

**适配 Capy 0.14.1（Windows x64）· 词典 10,994 条 · 运行时 v1.3.0**

### 新增

- **词典扩充至 10,994 条**（+1,800）：覆盖 Capy 0.14.1 新增界面文案——代码评审严重度与 GitHub 评论设置、工作区迁移、VM 管理、API 副本读取、计费与 SSO 等页面；其中 1,781 条参考开源项目 [zoey7637/capy-zh-cn](https://github.com/zoey7637/capy-zh-cn)（MIT）并经本项目词典管线逐条校验「英文原文真实存在于 0.14.1 安装包」后导入，术语已按本项目规范归一（线程→会话、积分→点数等）
- **标题分段翻译**：`document.title` 按 `| – — ·` 分隔符拆段逐段翻译，不再只认 ` | Capy` 后缀
- **标点 / 括号回退**：词典收「Save changes」而界面是「Save changes?」时自动补中文问号（`...` → `……`）；`(optional)` 这类括号注释命中词典时译作「（可选）」
- **新属性覆盖**：`aria-placeholder`、`data-tooltip`、`data-title`
- **按钮 value 翻译**：`<input type="submit|button|reset">` 的 `value` 文案；普通文本输入框不受影响

### 改进

- **跳过选择器扩充**（参考 [ThanatosXingYu/capy-desktop-chinese](https://github.com/ThanatosXingYu/capy-desktop-chinese)，MIT）：代码块 / 终端（`.wterm`、`[data-terminal]`、`.shiki`、`.katex`、`.mermaid`）、Markdown 内部节点（`[data-md-*]`、`[data-markdown-*]`）、会话引用与气泡正文（`[data-bubble-body]`、`[data-quote-source]`、`[data-slot="reply-quote|ask-context|drive-references"]`）一律不翻，减少误伤用户内容
- 词典版本 1.0.0 → 1.1.0

### 说明

- Capy 0.14.1 安装包逐文件比对：UI 字符串集与 0.14.0 一致，新版文案已全部入库；0.14.0 同样适用
- 仍是免安装单文件 exe，依赖系统自带 WebView2 运行时
- 未做代码签名，SmartScreen 提示「未知发布者」属预期：更多信息 → 仍要运行
- Capy 自动更新后界面脚本被覆盖，打开本工具点「重新应用」即可恢复汉化

---

## v1.2.0

**适配 Capy 0.13.2（Windows x64）· Tauri 2 / WebView2 单文件版**

### 新增

- **探索（Explore）目录全量汉化**：398 张卡片名称与描述、1167 条技能短描述、176 条 starter、140 组自动化名称与用途、前置条件、安装表单、主题描述及探索页/插件详情 UI 文案全部入库
- **探索上下文词典**：`/explore` 路由下优先命中 6 条上下文词条（Box / Port / Previous / Next / Runs / Live），解决与全局词义冲突；离开探索页自动恢复全局翻译
- 词典规模：9194 条词条 + 297 条动态匹配规则

### 改进

- 词典构建管线扩展：`explore-zh.json` / `explore-overrides.json` 纳入合并与审计，`dict:check` / `dict-integrity.test.cjs` 同步覆盖
- 帮助页 FAQ 更新词条数量描述

### 说明

- 仍是免安装单文件 exe，依赖系统自带 WebView2 运行时
- 未做代码签名，SmartScreen 提示「未知发布者」属预期：更多信息 → 仍要运行
- Capy 自动更新后界面脚本被覆盖，打开本工具点「重新应用」即可恢复汉化

---

## 模板（下个版本复制此段填写）

```markdown
## vX.Y.Z

**适配 Capy <版本>（Windows x64）**

### 新增
- …

### 修复
- …

### 改进
- …

### 说明
- 适配的 Capy 版本变化（如有）
- 破坏性变更 / 迁移说明（如有）
- 已知问题
```
