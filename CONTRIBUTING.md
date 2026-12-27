# 参与贡献

本仓库是 **Capy 桌面端一键汉化工具** 的源码与词典工程（Tauri 2 / Rust 后端 + 原生 HTML/CSS/JS 前端）。
改动前请先读 [README.md](README.md) 了解注入原理，再按本文的流程动手。除特别说明外，命令都在 `capy-zh-tauri/` 目录里执行。

---

## 一、环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10/11 x64（工具本身只支持 Windows） |
| Rust | **≥ 1.77.2**（开发机实测 1.99）；首次构建需要能访问 crates 源（仓库已配置 `.cargo/config.toml` 走 rsproxy 镜像），构建一次后依赖会缓存到本机，可 `--offline` 构建 |
| Node.js | **≥ 22**（仅词典脚本与测试使用，运行成品不需要） |
| WebView2 | 系统自带（Windows 10/11 默认已安装），成品运行依赖 |
| 运行工具 | `src-tauri\target\release\capy-zh-tauri.exe`，或 `cargo run`（开发模式） |

词典脚本与测试只用 Node 内置模块，不联网、不碰真实 Capy 安装目录：它们在临时目录里造数据。

---

## 二、常用命令

```powershell
cd capy-zh-tauri

# 后端
cd src-tauri
cargo check                      :: 快速类型检查
cargo test --offline             :: Rust 单元测试（运行时注入、词典、版本、原子写入）
cargo build --release --offline  :: 构建成品（LTO，约 2.5 分钟）
cd ..

# 词典与测试（只需 Node.js）
npm run dict:build   :: 由 manual-*.json + mt-cache.json + rules.json 重建 src-tauri/dict/zh-CN.json
npm run dict:check   :: 词典体检：检查构建产物、人工源、规则与统计阈值，输出人类可读表格
npm run dict:audit   :: 覆盖率审计：扫描本机 Capy 渲染层字面量，列出未覆盖文案
npm run dict:rules   :: 规则用例检查
npm test             :: 词典完整性测试（node:test）
```

| 命令 | 什么时候跑 | 通过标准 |
| --- | --- | --- |
| `cargo check` | 改完任何 `.rs` 之后 | 无错误 |
| `cargo test --offline` | 改完 `runtime.rs` / `dictionary.rs` / `capy.rs` 之后 | 全部用例通过（当前 13 个） |
| `cargo build --release --offline` | 交付前 | 生成 `src-tauri\target\release\capy-zh-tauri.exe` |
| `npm run dict:check` | 改词典/规则/构建产物前后 | 结论 `PASS`，退出码 0 |
| `npm run dict:build` | 只在改完 `scripts/dict/*.json` 之后 | 重新生成 `src-tauri/dict/zh-CN.json` |
| `npm test` | 每次提交前 | 全部用例通过（当前 10 个） |

体检器还有两个有用的开关：

```powershell
node scripts/dict/check-dict.cjs --strict        :: 已登记的已知问题也判失败（清债用）
node scripts/dict/check-dict.cjs --json          :: 机器可读输出
```

体检规则（错误码）包括：`banned-term`（线程/积分/船长等违禁术语）、`brand-alias` / `brand-latin`（品牌被译成中文）、
`empty-key`、`key-whitespace`、`empty-value`、`value-whitespace`、`value-cr`、`value-newline`、
`duplicate-key`、`stale-build`（人工源改了但没重新构建）、`stale-explore`（`explore` 段与 `explore-overrides.json` 不同步）、`rule-pattern` / `rule-replacement`（正则无法编译或替换串为空）。

---

## 三、改词典的正确流程

**永远不要直接手改 `src-tauri/dict/zh-CN.json`** —— 它是构建产物，下一次 `dict:build` 会被覆盖。

1. **选对文件**
   - `scripts/dict/manual-core.json`：界面主干术语，人工精校；
   - `scripts/dict/manual-extra.json`：补充条目；
   - `scripts/dict/manual-fixes.json`：覆盖机翻错误用；
   - `scripts/dict/explore-zh.json`：探索（Explore）目录全量汉化（卡片名称/描述、技能短描述、starter、自动化、前置条件、安装表单、主题描述、探索页与插件详情/添加页 UI），优先级最高；
   - `scripts/dict/explore-overrides.json`：探索页上下文词条，不进主词典，构建时写入 `zh-CN.json` 的 `explore` 段，运行时只在 `/explore` 路由下优先命中（如 `Box` / `Port` 品牌名、分页 `Previous` / `Next`、`Runs`、`Live`）；
   - `scripts/dict/rules.json`：带占位符的动态规则，形如 `["^Took (\\d+) steps?$", "", "执行了 $1 步"]`；
   - `scripts/dict/mt-cache.json`：机翻缓存，**不直接改**（构建时会做术语纠偏）。
2. **写词条**：键必须是 Capy 界面里的原文（大小写、标点、换行数都要一致），值不要带首尾空格，换行数与原文相同。
   品牌名（Capy / GitHub / Slack / Modal / Figma …）一律保留拉丁写法。
3. `npm run dict:build` —— 重新生成构建产物。
4. `npm run dict:check` —— 体检必须 `PASS`；若报 `stale-build` 说明还没构建，报 `banned-term` / `brand-alias` 就顺手改掉。
5. `npm test` —— 词典完整性测试会拿着真实词典逐条复核（违禁术语、品牌、空白、换行、重复键、覆盖率阈值）。
6. 把改动一起提交（`scripts/dict/*.json` 与重建后的 `src-tauri/dict/zh-CN.json` 必须同一个提交，否则别人拉下来就是 `stale-build`）。

> 已知问题基线写在 `scripts/dict/check-dict.cjs` 的 `KNOWN_ISSUES` 里：某些存量缺陷暂不判失败，只在报告里列出。
> 修掉一条就把对应行删掉；重复键这类存量债务用 `{ file, rule, maxCount }` 记上限，清理后把 `maxCount` 往下调。最终目标是清空。

---

## 四、改界面与后端的约定

- **前端零框架**：`src/index.html` + `src/styles.css` + `src/app.js`，通过 `src/bridge.js` 暴露的 `window.capyTool` 调 Tauri 命令（`invoke`）。新增命令时同时改 `bridge.js` 与 `src-tauri/src/main.rs` 的 `invoke_handler`。
- **设计系统**：颜色、字体、圆角、缓动全部走 `styles.css` 顶部的 CSS 变量（亮色在 `:root`，暗色在 `html[data-theme="dark"]`）；不要写死颜色，也不要用 `transition: all`。
- **动效**：只用 `transform` / `opacity` 做过渡，自定义缓动 `--ease-out`；`prefers-reduced-motion` 下关闭动画；按钮按下用 `:active { transform: scale(0.97) }`。
- **可访问性**：交互元素保留 `title` / `aria-label`，弹窗保留焦点陷阱与 Esc 关闭，长文本截断必须带 `title`。
- **后端**：`capy.rs` 负责检测 / 备份 / 汉化 / 还原 / 启动关闭，`dictionary.rs` 负责词典合并与覆盖，`runtime.rs` 负责把词典注入 `translator.template.js`；`main.rs` 只做命令编排、日志与对话框。改 `translator.template.js` 后需要重新构建 exe 才会生效（它被 `include_str!` 打进二进制）。
- **数据目录**：`%APPDATA%\Capy汉化工具\`（`settings.json`、`overrides.json`、`backups/`、`logs/`）；测试与脚本不要读写真实目录。

---

## 五、分支与提交规范

- 从 `main` 开短命分支：`feat/<主题>`、`fix/<主题>`、`docs/<主题>`，例如 `feat/proof-sheet-ui`。
- 一个分支只做一件事；文件地盘重叠的改动请拆开，别把词典、界面、核心逻辑混在一个分支里。
- 提交信息用 Conventional Commits 风格 + 中文正文：
  ```
  fix(dict): 体检器补 value-whitespace 与 value-cr 检查

  人工源循环此前只查空值与换行，译文首尾多余空格能悄悄进产物。
  ```
  常用前缀：`feat` / `fix` / `test` / `docs` / `chore` / `refactor`。
- 不要提交 `node_modules/`、`src-tauri/target/`、`src-tauri/gen/schemas/`、`release/`、临时文件与 `*.log`（已在 `.gitignore` 里）；也不要提交测试用的临时目录（用 `fs.mkdtempSync` + `t.after` 清理）。
- 合并前确保：`cargo check`、`cargo test --offline`、`npm test`、`npm run dict:check` 全绿，工作区干净。

---

## 六、如何新增测试

后端测试写在对应 `.rs` 文件末尾的 `#[cfg(test)] mod tests` 里（`cargo test --offline` 运行，不碰真实 Capy 目录与 `%APPDATA%`）；词典与脚本测试放在 `capy-zh-tauri/tests/`，命名为 `*.test.cjs`，用 Node 内置的 `node:test`（无需依赖）：

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('一句话说明被测行为', (t) => {
  // t.after(() => ...) 做清理
  assert.equal(actual, expected);
});
```

约定与技巧：

- **不碰真实环境**：`%APPDATA%` 里的 overrides、真实 Capy 安装目录、真实 `acquisition.v1.js` 都不能读写。
  用 `fs.mkdtempSync(path.join(os.tmpdir(), 'capyzh-xxx-'))` 造临时目录，`t.after(() => fs.rmSync(dir, { recursive: true, force: true }))` 收尾。
- **坏数据要逐类命中**：`tests/dict-integrity.test.cjs` 用一份人造坏词典验证体检器能抓到每一类问题。
  新增体检规则时，同时往那份夹具里加一条坏数据、并把它列进期望的错误码集合 —— 否则规则没被测试覆盖。
- **临时目录里的同名文件**：注意 `JSON.parse` 会静默保留重复键的最后一个值，测「译文首尾空白」这类场景时别让夹具里的值被重复键覆盖掉。
- 用例名写中文、说清行为，一个断言组只测一件事；新增测试后 `node --test tests/<文件>` 单独跑一遍，再 `npm test` 整体跑。
