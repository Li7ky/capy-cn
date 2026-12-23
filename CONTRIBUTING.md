# 参与贡献

本仓库是 **Capy 桌面端一键汉化工具** 的源码与词典工程（Electron + 原生 HTML/CSS/JS）。
改动前请先读 [README.md](README.md) 了解注入原理，再按本文的流程动手。所有命令都在 `Capy汉化工具/` 目录里执行。

---

## 一、环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10/11 x64（工具本身只支持 Windows） |
| Node.js | **≥ 22**（`node:test` 与 `require('node:...')` 风格）；开发机实测 v26 |
| npm | 随 Node 附带即可 |
| 依赖 | `npm install`（只有 `electron` / `sharp` / `png-to-ico` 三个 devDependencies，均为打包与图标生成用） |
| 运行工具 | `npm start`（Electron 窗口），需要本机已安装 Capy |

测试与体检器 **不需要** 装依赖，也不联网、不碰真实 Capy 安装目录：它们只用 Node 内置模块，并在临时目录里造数据。

---

## 二、四条命令

```bat
cd Capy汉化工具

npm run check       :: 语法自检：node --check 主进程、preload 与 core 三件套
npm test            :: 单元测试：node --test tests/（node:test + node:assert，无框架）
npm run dict:check  :: 词典体检：检查构建产物、人工源、规则与统计阈值，输出人类可读表格
npm run dict:build  :: 由 manual-*.json + mt-cache.json + rules.json 重建 src/dict/zh-CN.json
```

| 命令 | 什么时候跑 | 通过标准 |
| --- | --- | --- |
| `npm run check` | 改完任何 `.cjs` 之后 | 无语法错误，静默退出码 0 |
| `npm test` | 每次提交前 | 全部用例通过（当前 31 个） |
| `npm run dict:check` | 改词典/规则/构建产物前后 | 结论 `PASS`，退出码 0 |
| `npm run dict:build` | 只在改完 `scripts/dict/*.json` 之后 | 重新生成 `src/dict/zh-CN.json` |

体检器还有两个有用的开关：

```bat
node scripts/dict/check-dict.cjs --strict        :: 已登记的已知问题也判失败（清债用）
node scripts/dict/check-dict.cjs --json          :: 机器可读输出
```

体检规则（错误码）包括：`banned-term`（线程/积分/船长等违禁术语）、`brand-alias` / `brand-latin`（品牌被译成中文）、
`empty-key`、`key-whitespace`、`empty-value`、`value-whitespace`、`value-cr`、`value-newline`、
`duplicate-key`、`stale-build`（人工源改了但没重新构建）、`rule-pattern` / `rule-replacement`（正则无法编译或替换串为空）。

---

## 三、改词典的正确流程

**永远不要直接手改 `src/dict/zh-CN.json`** —— 它是构建产物，下一次 `dict:build` 会被覆盖。

1. **选对文件**
   - `scripts/dict/manual-core.json`：界面主干术语，人工精校，优先级最高；
   - `scripts/dict/manual-extra.json`：补充条目；
   - `scripts/dict/manual-fixes.json`：覆盖机翻错误用。
   - `scripts/dict/rules.json`：带占位符的动态规则，形如 `["^Took (\\d+) steps?$", "", "执行了 $1 步"]`；
   - `scripts/dict/mt-cache.json`：机翻缓存，**不直接改**（构建时会做术语纠偏）。
2. **写词条**：键必须是 Capy 界面里的原文（大小写、标点、换行数都要一致），值不要带首尾空格，换行数与原文相同。
   品牌名（Capy / Claude / GitHub / Slack / Modal / Qwen …）一律保留拉丁写法。
3. `npm run dict:build` —— 重新生成构建产物。
4. `npm run dict:check` —— 体检必须 `PASS`；若报 `stale-build` 说明还没构建，报 `banned-term` / `brand-alias` 就顺手改掉。
5. `npm test` —— 词典完整性测试会拿着真实词典逐条复核（违禁术语、品牌、空白、换行、重复键、覆盖率阈值）。
6. 把改动一起提交（`scripts/dict/*.json` 与重建后的 `src/dict/zh-CN.json` 必须同一个提交，否则别人拉下来就是 `stale-build`）。

> 已知问题基线写在 `scripts/dict/check-dict.cjs` 的 `KNOWN_ISSUES` 里：某些存量缺陷暂不判失败，只在报告里列出。
> 修掉一条就把对应行删掉；重复键这类存量债务用 `{ file, rule, maxCount }` 记上限，清理后把 `maxCount` 往下调。最终目标是清空。

---

## 四、分支与提交规范

- 从 `main` 开短命分支：`feat/<主题>`、`fix/<主题>`、`docs/<主题>`，例如 `feat/tests-and-dict-check`。
- 一个分支只做一件事；文件地盘重叠的改动请拆开，别把词典、界面、核心逻辑混在一个分支里。
- 提交信息用 Conventional Commits 风格 + 中文正文：
  ```
  fix(dict): 体检器补 value-whitespace 与 value-cr 检查

  人工源循环此前只查空值与换行，译文首尾多余空格能悄悄进产物。
  ```
  常用前缀：`feat` / `fix` / `test` / `docs` / `chore` / `refactor`。
- 不要提交 `node_modules/`、`release/`、临时文件与 `*.log`（已在 `.gitignore` 里）；也不要提交测试用的临时目录（用 `fs.mkdtempSync` + `t.after` 清理）。
- 合并前确保：`npm run check`、`npm test`、`npm run dict:check` 三绿，工作区干净。

---

## 五、如何新增测试

测试放在 `Capy汉化工具/tests/`，命名为 `*.test.cjs`，用 Node 内置的 `node:test`（无需依赖）：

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
- **依赖注入**：`src/core/capy.cjs` 的 `CapyLocalizer` 接受 `deps`（`fs`、进程列表/关闭/启动），测试里一律 stub，绝不真关用户的 Capy。
- **坏数据要逐类命中**：`tests/dict-integrity.test.cjs` 用一份人造坏词典验证体检器能抓到每一类问题。
  新增体检规则时，同时往那份夹具里加一条坏数据、并把它列进期望的错误码集合 —— 否则规则没被测试覆盖。
- **临时目录里的同名文件**：注意 `JSON.parse` 会静默保留重复键的最后一个值，测「译文首尾空白」这类场景时别让夹具里的值被重复键覆盖掉。
- 用例名写中文、说清行为，一个断言组只测一件事；新增测试后 `node --test tests/<文件>` 单独跑一遍，再 `npm test` 整体跑。
