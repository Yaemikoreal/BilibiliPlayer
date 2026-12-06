# 更新日志

本文件记录 dsh-bili-fenshen 插件的版本变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.5.0] - 2026-12-04

### 变更（破坏性）

- **控制台从 5 页签改为 3 页签**：今日 / 记录 / 配置。旧的页签 id
  （`overview` / `activity` / `reports` / `persona` / `settings` 等）由 `TAB_ALIAS` 兼容，深链不会失效。
- 取消 v4 的每页页头（标题 + intro + 工具条，约占 110px），换成吸顶栏：页签 + 运行状态 + 账号 + 唯一主操作「跑一轮」。
- 今日页改为一屏工作台：数字带 / 最近说的 / 右栏（下一轮 · 近 7 天 · 上一轮 · 人设）。
- 记录页把「动态」与「报告」合并：一轮一组两级折叠，筛选收成 7 个 chip，阶段轨显示人话时间。
- 配置页改为左导航 5 组（值班节奏 / 配额 / 内容与禁令 / 人设 / 模型与环境）+ 渐进披露 + 显式保存栏。

### 修复

- **记录 / 报告 / 人设页白屏**：
  - `RecordsPage` 中 `forEach(...)` 后行首缺少分号，`(` 被解析成对上一行结果的函数调用（ASI 陷阱）；
  - 人设页 `active` / `debtKeys` / `p` 三个标识符未定义；
  - `Markdown` 组件在重构中丢失，报告视图无法渲染。
- 数字格误用步进控件的 `.bf-num` 类，整格被套成输入框外观。
- 阶段轨直接显示原始 ISO 时间戳，改为 `hh:mm`。
- 中性标签对比度不足；配置行高 60 → 44；标签被 `summary` 的 flex 布局挤成独立一行。
- 秒表超过一小时显示 `534:21`，改为 `h:mm:ss`。
- 人设卡字符数按 JSON 长度计算（显示「红线 · 2 字符」），改为纯文本长度。
- 窄屏主操作「跑一轮」被挤出可视区（820 / 680 / 480 三档断点重新排布）。

### UI 一致性（2026-12-04 反馈）

- `.bf-modal-actions` 从未定义样式，扫码登录与确认弹窗的按钮贴着弹窗底边 —— 补上右对齐、`gap 8`、上边距 20。
- `.bf-link` 存在两条互相覆盖的基础规则，按钮型文字链接透出浏览器默认内边距，
  与其他文本链接对不齐 —— 合并为唯一一条（`inline-flex` + 28px 高），位置改由外层容器类决定。
- 配置页配额数值只能点 −/+ —— 改为可直接键入，失焦 / 回车时钳位提交，非法输入还原，Esc 取消。
- 弹窗标题右内边距 14 → 24，与正文对齐。

### 接口与安全

- `bili_received_replies` 入口接 `_verify_sidepass` 旁路核对，账本落 `type:'verify'` 事件，由 `lib/verify.js` 派生熔断。
- 人设端点从 `index.js` 的 `legacyHandle` 迁出到 `lib/persona-routes.js`；`test/route-ownership.test.js` 守住路由单一归属。
- 报告正文先转义再拼 HTML（`out/` 下的文件由 Agent 写入，不能当可信 HTML）。

### 测试

- `client.render-smoke.mjs` 按三页签重写，覆盖空闲 / 运行中 / 压审 / 发言门控四态，并新增样式统一守卫
  （弹窗底栏、文字链接单一规则、步进控件可键入）。
- 新增 `route-ownership` / `verify` / `realtime` / `docs-drift` / `mcp-write-paths` 用例。
- 全量 `node --test test/*.test.js` 509 项通过。

## 历史版本

`v0.4.0` 之后、`0.5.0` 之前的设计迭代（V3 / V4，7 页签 → 5 页签）没有单独打 tag，
细节见 `dsh-plugin/CONSOLE-DESIGN.md` 与 `docs/analysis/` 下的对应设计文档。
