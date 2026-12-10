# dsh-bili-fenshen ｜ B站分身

DeepSeek Harness 插件。挂载本仓库的本地 MCP 数据层（35 个工具），以值班章程、人设卡与账本为核心，让 Agent 按排班和配额照看一个B站小号。

适用场景是单机、自用、小号。默认关闭自动值班；建议先手动跑一轮，确认账号、模型与工具链都正常，再打开排班。

## 组成

| 文件 | 职责 |
|---|---|
| `cordis.patch.yml` | bundle 挂载声明：MCP connection（stdio → 项目 venv 的 `mcp_server.py`）与 Host 插件行 |
| `index.js` | Host：排班、值班轮生命周期、overlay 生成、提示词装配、账本与报告落盘、HTTP 路由、扫码登录 |
| `client.js` | Client：控制台 3 页（今日 / 记录 / 配置），数据全部来自本机 API |
| `lib/*.js` | 纯逻辑：账本、排班、聚合、配置、回复映射、发后复核、诊断、实时信封 |
| `lib/persona/*.js` | 人设卡、编译、状态、语料、见闻、体检、门控、自演化、版本 |
| `prompts/duty.md` | 值班章程：内容判据、互动纪律、提示注入防御 |
| `prompts/persona/*.card.json` | 运行时人设卡；默认 `whale`（豆腐），另附 `elaina` 与 `generic` |
| `test/*.test.js` | `npm test`（`node --test`）单测；另有独立离线脚本 |
| `templates/` | DSH 模板拷贝，仅作开发参考 |

## 安装

前置：本仓库已 clone、Python 3.10+ 虚拟环境已建好、依赖已安装、DSH 桌面版可用。

```powershell
# 1. 安装 bundle（路径由插件位置自动推导，无需改任何文件）
dsh plugin --profile desktop add link:<项目路径>/dsh-plugin
# 2. 重启 DSH
```

装好后打开左侧栏「B站分身」：

1. 点右上角「重新扫码」，用B站 App 扫码并确认，建议选择长期登录。
2. 到「配置 → 模型与环境」跑一次「一键诊断」，确认依赖、MCP 连接、登录、模型与控制台路由均就绪。
3. 点「跑一轮」。

`cordis.patch.yml` 里的 MCP 路径（`command` / `args` / `cwd`）由 `!!js` 表达式从插件位置推导，换机器、clone 到任意路径都不用改。MCP 侧代码由宿主在启动时拉起为独立进程，修改 `mcp_server.py` 后需要重启 DSH。

## 控制台

控制台 3 页，每页回答一个问题：

- **今日**：它今天做了什么、正在做什么、下一轮什么时候。包含产出数字、最近说过的话、下一轮、近七天走势、上一轮结果与人设状态；运行中展开阶段轨、秒表、工具计数与事件流。
- **记录**：它看过与说过什么。动态与报告两个视图；每个视频按「刷到 → 看 → 赞 → 评 → 接话 → 被回复 → 我回」聚合，支持搜索与类型筛选。
- **配置**：怎么调它。左侧五组：值班节奏、配额、内容与禁令、人设、模型与环境。保存写入 `<家目录>/config.json` 覆盖层，不改用户的 patch 文件，保存即热生效。

数据面使用单一概览信封与 SSE：服务端一次算完整屏数据，文件变化、轮次起止、配置保存都会推送；运行中每 1.5 秒推送一帧进度。断流自动降级为轮询，页头显示数据新鲜度。没人查看控制台且没有值班时，概览刷新与账号拉取停止；回复通知轮询仅在近 7 天有发言时出网。

## 值班轮

1. 到点（或手动触发）后，Host 生成一次性 overlay，执行 `dsh --profile headless --patch overlay "值班提示词"`，拉起独立会话。
2. 该轮只注册白名单内的 MCP 工具（`BILI_MCP_TOOLS`）。上传、私信、投稿等高权限工具不存在，而不是被拒绝。
3. Agent 按章程执行：查回复 → 拉内容源 → 判重 → 读字幕与评论 → 执行动作 → 写账本与报告。
4. 每轮 20 分钟硬超时；到点先 SIGTERM，再杀整棵进程树。轮末由宿主从账本确定性渲染日报与 `seen.md`（空轮也留一行）。
5. 值班轮使用独立 headless profile（默认 `headless`），与桌面 `desktop` profile 分开。模型可跟随会话默认，也可在配置页单独指定。

白名单由 `dutyTools` 配置，加上 `bili_feed`，并剔除 `bili_ledger_append` / `bili_report_append`（记账与报告由工具层自动完成）；关闭人设自演化时会自动剔除 `bili_persona_note`。开启自动关注拉取时会确保 `bili_followings` 在白名单内。

## 人设

开箱默认人设是「豆腐」（`whale.card.json`，v4.0.0）：DeepSeek 鲸鱼娘的社区二创，非官方，仅限非商业使用。另附「伊蕾娜」（`elaina.card.json`）与「路人甲」（`generic.card.json`）两张示例卡。三张卡的许可各不相同，详见卡内 `license` 字段。

- 运行时事实来源是人设卡 JSON，不是设置页里的文本框。
- 人设编译分三通道：C1（身份与见闻索引）放在章程之前，C2（今日状态、语料样本、最后一公里）放在整轮末尾，C3 在生成期通过 `bili_persona_lore` 按需读取见闻正文。
- 今日状态、语料库、见闻库、体检与版本对比都在「配置 → 人设」里；这是人设内容的唯一编辑入口。
- 旧版 `personaPrompt`（一段文字或文件路径）仍保留为兼容直通，入口在「人设卡 → 回滚出口」。
- 发布前的 lint 规则由 `lib/persona/lint.js` 导出到 `<家目录>/persona/lint-rules.json`，Python 侧执行同一份规则。

## 配置

默认值在 `cordis.patch.yml` 的 `config`；控制台保存写入 `<家目录>/config.json` 覆盖层，逐字段覆盖。

**调度**

- `autoDuty`：自动值班总开关，默认关闭。
- `dutyScheduleMode`：`windows`（谷时窗口）/ `interval`（固定间隔）/ `daily`（每天指定时间）。
- `windows`：`noon`（12:00–14:00）与 `night`（18:00–次日 09:00），每窗每天最多一次。
- `interval`：`dutyIntervalMinutes`（10–1440，默认 180），`dutyActiveStart` / `dutyActiveEnd` 限定活跃时段，开始晚于结束表示跨夜。
- `daily`：`dutyDailyTimes`，`HH:MM` 数组，最多 8 个。
- 三种模式都受 `dutyWeekdays` 过滤（ISO：周一 = 1，周日 = 7；空数组视为每天）。

**配额**

`perDay`（每天挑中视频数）、`commentsPerDay`、`commentsPerRound`、`likesPerDay`、`dynamicsPerDay`、`repliesPerRound`（跟进回复）、`replyOthersPerRound`（主动接话，0 表示只扫描不发）。

**内容源**

`followUids`（指定 UP 主，可选）、`followAuto`（自动拉取「最常访问」，默认开）、`followPerRound`（每轮取前几个，默认 8）、`keywords`、`avoidList`（BV 号 / UP 主 / 标题关键词）。

**禁令**

`banPrivacy`、`banImpersonation`、`banControversy`、`banRepeat`、`banReplyRefusal` 默认全开；`dynamicPureText` 控制是否允许纯文本感想动态。

**人设与门控**

`personaPrompt`（legacy 直通）、`growthEnable`、`growthAutoPromote`、`growthCheckedOnly`、`speakGateMode`（`observe` 默认 / `enforce`）。

**运行环境**

`dshBin`、`headlessProfile`、`modelProvider`、`modelName`、`modelReasoningEffort`、`dutyTools`、`reportLevel`（`full` / `brief` / `off`）。

模型三个字段留空时跟随当前会话默认。推理强度只在模型支持时写入 headless 配置，避免 headless 轮因不支持的参数退出。

## 账本与报告

控制台的事实来源是 `<家目录>/ledger.jsonl`，一行一个事件，只追加不修改。值班轮按章程记账；宿主每 5 分钟拉取回复通知补 `reply-in`；轮末从当日日报兜底回填缺失事件，标注「据报告回填」。

报告 `out/<日期>.md` 是给人读的摘要，同时作为兜底回填的来源。月度归档在 `digest/`。

| 文件 | 内容 |
|---|---|
| `ledger.jsonl` | 账本事件，配额与控制台的事实来源 |
| `out/<日期>.md` | 当日日报 |
| `digest/<年-月>.md` | 月度归档 |
| `state.json` | 运行态：上次运行、排班槽位、熔断确认时间等 |
| `config.json` | 控制台保存的配置覆盖层 |
| `duty.log` | 宿主值班日志，按大小轮转 |
| `persona/` | 生效人设卡、今日状态、语料库、见闻、版本与 lint 规则 |
| `seen.md` | 人工可读的判重档案 |
| `verify-pending.jsonl` | 已发出、待复核的评论，7 天 TTL |

## 发后复核与熔断

接口回执成功不等于评论公开可见。发后复核链路如下：

1. `bili_reply` 发出评论时，数据层尽力取得 `rpid`，写入 `verify-pending.jsonl`。
2. 下一轮第 0 步，Agent 按章程调用 `bili_received_replies`；入口旁路核对已过 10 分钟宽限窗的条目，每次最多 5 条，两次核对至少间隔 10 分钟。
3. 核对结果直接写入账本 `verify` 事件（`found` / `missing` / `probe-error`），不占工具位，也不需要模型发起额外回合。
4. 控制台据此派生七日汇总。当天两条以上被核为不可见时，自动值班暂停触发，直到账号主人在控制台点「恢复值班」。熔断只拦自动值班，不拦手动「跑一轮」，也不改配置文件。

`bili_verify_recent_comments` 保留给账号主人手动排查，与旁路复核共用同一套核对逻辑。

## 一键诊断

设置页「安装自检」、控制台「配置 → 模型与环境」、Agent 工具 `bili_fenshen_diagnose` 三个入口，检查同一组 10 项：

| 检查 | 说明 |
|---|---|
| Python 解释器 | 项目 `.venv` 中的解释器是否存在且可执行 |
| Python 依赖 | `mcp`、`bilibili_api`、`aiohttp` 必需；`qrcode` 可选 |
| MCP Server 文件 | `mcp_server.py` 存在且可编译 |
| MCP 连接 | `mcp__bili-fenshen__*` 工具是否已注册 |
| 登录凭证 | 凭证存在且 `nav` 接口返回已登录 |
| dsh CLI | 值班轮要 spawn 的 `bin.js` 是否找得到 |
| headless profile | `~/.dsh/profiles/<headlessProfile>` 是否存在 |
| 家目录可写 | 写探针文件再删除 |
| 模型可用 | 选择的 provider 与 model 是否在模型目录中 |
| 控制台路由 | `/api/bili-fenshen/*` 是否已挂载 |

## 宿主工具

除 MCP 工具外，插件还注册三个宿主工具：

- `bili_fenshen_status`：状态与配额。
- `bili_fenshen_run`：立即跑一轮。
- `bili_fenshen_diagnose`：一键诊断。

## 安全边界

- 凭证只存本机 `bili_credential.json`，已被 `.gitignore` 排除；路径可用 `BILI_CRED_FILE` 覆盖。
- 值班轮使用独立 headless profile 与工具白名单，高权限工具在那一轮不可见。
- 默认禁令可在控制台逐项开关；提示注入防御、报告与记账保底纪律不可关闭。
- 自动化有被平台限流、压审或限制功能的风险。请只在小号上使用，并自行承担账号与内容风险。
- 本项目仅供学习与研究，与哔哩哔哩官方无关。

## 测试

```bash
cd dsh-plugin
npm test                          # node --test test/*.test.js
node test/index.integration.mjs   # 离线：路由组合与 404 兜底
node test/e2e-fixture.mjs         # 离线：账本 → /activity /seen /log
node test/client.smoke.mjs        # 离线：client.js 可加载与槽位注册
```

`test/mcp-write-paths.test.js`、`persona.lint*.test.js` 等会 spawn Python 跑离线探针；CI 会安装依赖并设置 `BILI_PYTHON`，这些用例在 CI 上必须真实执行。真实出网写B站的操作不要写进自动测试。

## 相关文档

- [../README.md](../README.md)：项目总览与安装入口
- [../docs/INSTALL.md](../docs/INSTALL.md)：安装与客户端配置
- [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)：分层、值班管线与数据流
- [../docs/TOOLS.md](../docs/TOOLS.md)：MCP 工具参考
- [../CONTEXT.md](../CONTEXT.md)：领域术语
- [../SECURITY.md](../SECURITY.md)：凭证与漏洞处理
