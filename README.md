# Capy 汉化工具 · 一键把 Capy 桌面端变成简体中文

![概览](docs/screenshots/01-概览.png)

---

## 为什么需要它

Capy 没有内置中文（只带 `en-US` 语言包，界面层无 i18n 框架）；GitHub 上仅有的两个社区汉化项目分别只适配 0.10.0 / 0.12.0 且都是命令行脚本，没有适配新版本的图形化成品。因此本仓库直接交付成品软件。




| 词典管理 | 设置 | 帮助 |
| --- | --- | --- |
| ![词典](docs/screenshots/02-词典管理.png) | ![设置](docs/screenshots/03-设置.png) | ![帮助](docs/screenshots/04-帮助与原理.png) |

暗色主题：

![暗色概览](docs/screenshots/06-暗色概览.png)

## 功能

- **概览**：Capy 版本 / 运行状态 / 汉化状态实时检测（含「Capy 更新后需重新应用」自愈提示）；一键汉化 / 重新应用 / 还原原版 / 启停 Capy；进度条 + 操作日志。
- **词典管理**：内置 **10,994 条词条 + 297 条动态匹配规则**
- **设置**：安装目录自动检测或手动指定；三个自动化开关；亮 / 暗 / 跟随系统主题；日志导出。


## Capy 更新后

自动更新会覆盖界面脚本、汉化失效。打开工具点「重新应用」即可，会自动为新版本重新备份并写入最新词典；旧版本备份按版本保留。

## 常见问题

- **SmartScreen 拦截？** 未签名程序属预期：更多信息 → 仍要运行。本工具只做本机汉化替换。
- **汉化后没变化？** 完全退出 Capy（含托盘）再打开；仍无效看「最近操作」日志。
- **影响登录 / 会话 / 项目数据吗？** 不会——不碰 `app.asar`、用户数据目录与网络请求。
- **某词没翻译 / 翻译不自然？** 词典管理里搜英文原文（与界面完全一致）→ 新增或编辑词条 → 重新应用。
- **品牌名 / 聊天 / 代码为什么不翻？** 有意设计：用户内容与专有名词保持原样，防误伤。
- **卸载？** 先点「还原原版」再删工具目录即可；不写注册表、不自启。



发版流程与变更记录见 [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md)；贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢

本项目站在开源社区的肩膀上，特别感谢以下项目的参考与词条贡献（均为 MIT 协议）：

- [zoey7637/capy-zh-cn](https://github.com/zoey7637/capy-zh-cn) —— 0.14.x 版本界面词条的主要来源；其中 1,781 条英文原文经逐条校验真实存在于 Capy 0.14.1 安装包后导入本词典，并按本项目术语规范归一
- [ThanatosXingYu/capy-desktop-chinese](https://github.com/ThanatosXingYu/capy-desktop-chinese) —— 运行时跳过选择器（代码块 / 终端 / Markdown 内部 / 会话引用）与标题分段翻译思路
- [wusudewu/capy-zh-patch](https://github.com/wusudewu/capy-zh-patch) —— 运行时工程结构与边界用例测试思路
- [renp666/capy-zh](https://github.com/renp666/capy-zh) —— 翻译引擎设计参考（规则回退、富文本块、缺失串收集）
- [ljm130906/capy-desktop-zh-cn](https://github.com/ljm130906/capy-desktop-zh-cn) —— 早期版本词表整理参考

## 已验证


---

*非官方本地化工具，与 Scrapybara, Inc. 无关；所有处理均在本机完成。*
