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
- [ ] GitHub Release 上传 `capy-zh-tauri-vX.Y.Z-win-x64.exe`，正文粘贴下方对应版本段落

## v1.2.0（当前）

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
