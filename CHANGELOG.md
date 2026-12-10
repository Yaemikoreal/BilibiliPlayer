# 更新日志

本文件记录 dsh-bili-fenshen 插件的版本变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 变更

- **报告 / 记账 / 判重从 Prompt 剥离**（PLAN-2026-12-09-PROMPT-OFFLOAD）：账本 `ledger.jsonl` 成为唯一事实源。
  - MCP 工具层：值班模式（`BILI_AUTO_LEDGER=1`）下 `bili_like` / `bili_reply` / `bili_send_dynamic` 成功后自动记账，
    读工具首见视频补 `view`；`BILI_DUTY_AUTO_FILTER=1` 时读工具按账本剔除已看过与不看清单命中项，
    `bili_like` 重复点赞、同视频重复根评论入口硬拦截。未设置环境变量时人类交互行为 100% 不变。
  - 宿主轮末由 `lib/report-render.js` 从账本确定性渲染 `out/<日期>.md`（full / brief / off）与 `seen.md`，
    并取消从日报正则回填账本；空轮也留一行退出码。
  - `buildDutyPrompt` / `duty.md` 删除记账契约、报告契约、判重表、已看过 / 已回复清单与接话扫描硬步骤；
  - 判重窗口改为**全历史**：新增 `<家目录>/seen-bvids.txt` 已看清单（账本清空也不丢），一次返回内的重复 BV 会被去重；
    入库时机是**动作/消费即入库**——只有进过账本的动作（view / like / comment / reply-out / dynamic / skip）
    或消费过的无字幕视频写进清单，仅被列表曝光的新视频下一轮仍会出现；
  - 账本缓存新增 `_LedgerCache.invalidate()`，`bili_ledger_append` / 旁路记账写盘后立即失效；
    Windows 低精度 mtime 下用 2 秒复用窗替代每次 stat，避免同秒写入读到旧缓存；
    值班轮白名单剔除 `bili_ledger_append` / `bili_report_append`（工具定义保留给手动使用）。

### 修复

- **`cordis.patch.yml` 不再硬编码绝对路径**：MCP 挂载的 `command` / `args` / `cwd` 改为 `!!js`
  表达式，从插件自身位置推导项目根与 venv 解释器；换机器、clone 到任意路径都不用再改文件。
  新增 `test/bundle-patch.test.js`（静态断言 + 本机有 js-yaml 时解析并求值三条路径），
  `CLAUDE.md` / `README` / `docs/INSTALL.md` / `docs/ARCHITECTURE.md` 同步更新。

### 变更（破坏性）

- **人设卡升级 5.0.0「演员脑」**：`whale.card.json` 改名「大肥鱼」，`identity` / `boundaries` /
  `redlines.why` 改写为第一人称信念，新增 `actor.outer` / `actor.inner` 分层骨架；
  `voice.moves`、`voice.avoid` 禁用词、P4 手感样本不再注入 prompt，改由质量门 L7 兜底。
  整轮 prompt 由约 24KB 降到约 3.6KB。质量门补 L9（学习笔记式书面腔）。
  控制台「人设」页编辑后仍热生效。
- **控制台三页改版**：今日 / 记录 / 配置页新增环形配额、预算可视与数字化展示，
  数据仍全部来自本机 API。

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
