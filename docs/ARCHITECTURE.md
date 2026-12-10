# 架构

> 面向维护者与二次开发者。本文描述当前 `main` 的分层、数据流与边界；行号会随改动漂移，定位以文件名与符号名为准。

## 1. 分层

| 层 | 产物 | 职责 | 不做什么 |
|---|---|---|---|
| Python 数据层 | `mcp_server.py` | B站 API 的唯一封装：登录、采集、发布、互动、通知，以及值班所需的账本、报告、见闻与复核工具 | 不排班、不管人设编译、不写控制台 |
| Host 插件层 | `dsh-plugin/index.js` + `lib/*.js` | 排班、值班轮生命周期、overlay 生成、提示词装配、账本与报告落盘、HTTP 路由、宿主工具 | 不直接出网写B站 |
| Client 控制台层 | `dsh-plugin/client.js` | 3 页控制台：今日、记录、配置；维护实时信封与事件流 | 不持有业务状态 |
| 纯逻辑层 | `dsh-plugin/lib/*.js` | 账本、排班、聚合、配置、人设、复核、诊断；`node --test` 覆盖 | 不产生 UI，不制造副作用 |

边界原则：**写操作只有一条路径**。Agent 调用 `bili_*` 工具；宿主只负责装配与落盘；控制台只读账本与写配置、人设卡。

## 2. 运行时全景

```mermaid
flowchart TB
    subgraph DSH["DeepSeek Harness 桌面端"]
        CLIENT["Client<br/>3 页控制台"]
        HOST["Host 插件<br/>排班 / 值班轮 / 路由 / 账本"]
        LIB["lib/*.js<br/>纯逻辑"]
        CLIENT -->|/api/bili-fenshen/*| HOST
        HOST --> LIB
    end

    subgraph HEADLESS["headless 值班会话"]
        AGENT["Agent<br/>按章程执行一轮"]
    end

    subgraph PY["Python 数据层"]
        MCP["mcp_server.py<br/>FastMCP / stdio / 35 个工具"]
    end

    HOME[("家目录<br/>ledger.jsonl · out/ · persona/ · state.json")]
    BILI[("B站 Web API")]

    HOST -->|到点 spawn| HEADLESS
    HOST -->|白名单 + 提示词| AGENT
    AGENT -->|MCP stdio| MCP
    MCP -->|读写| BILI
    MCP -->|记账 / 报告 / 见闻| HOME
    HOST -->|轮次 / 配置 / 日志| HOME
    LIB -->|聚合 / 派生| HOME
```

## 3. 一轮值班

1. **调度**：宿主定时器按 `lib/schedule.js` 判定是否到点；先记录本次槽位，再异步拉起 `runDuty`。
2. **准备**：首次运行播种人设；消化上一轮沉淀的语料候选；解析本轮模型。
3. **overlay**：生成一次性 headless profile 补丁，注入 MCP 白名单、`BILI_FENSHEN_ROUND_ID`、`BILI_AUTO_LEDGER` / `BILI_DUTY_AUTO_FILTER`、不看清单与模型配置。生成失败则本轮不 spawn。
4. **提示词**：`buildDutyPrompt` 按「C1 人设前段 → 章程 → 本轮参数 → C2 人设后段」装配。
5. **执行**：`spawn(dsh, [bin.js, --profile headless, --patch overlay, prompt])`。子进程输出进入实时事件流；stdout / stderr 各配持久 UTF-8 解码器。
6. **收尾**：写 `round-end`；扫过未接的视频补 `reply-scan(skipped)`；按 `reportLevel` 从账本确定性渲染 `out/<日期>.md` 与 `seen.md` 并幂等追加（空轮也留一行退出码）。
   不再解析日报回填账本——账本是唯一事实源。
7. **转正**：人设用量 pending 在轮末转正，冷却表闭环。
8. **超时**：20 分钟硬超时，先 SIGTERM，再杀整棵进程树，避免 Python MCP 成为孤儿。

值班轮使用独立 profile（默认 `headless`），与桌面 `desktop` profile 分开。

```mermaid
sequenceDiagram
    autonumber
    participant T as tick
    participant R as runDuty
    participant P as buildDutyPrompt
    participant D as headless dsh
    participant M as mcp_server
    participant F as 家目录

    T->>R: 到点 / 手动触发
    R->>F: buildOverlay + 轮次状态
    R->>P: 装配人设与章程
    P-->>R: prompt
    R->>D: spawn(--profile headless --patch overlay)
    D->>M: bili_received_replies（第 0 步，旁路复核）
    D->>M: 拉内容源 / 读字幕 / 看评论
    D->>M: 点赞 / 评论 / 接话 / 动态
    M->>F: ledger.jsonl（工具旁路自动记账）
    D-->>R: 进程退出或超时
    R->>F: round-end / 从账本渲染 out/<日期>.md 与 seen.md
```

## 4. 提示词装配

`buildDutyPrompt` 的顺序决定模型看到什么，也决定约束的位置：

1. 一句身份声明。
2. **C1**：身份、红线、见闻索引。放在章程之前，只放整轮不变的事实。
3. **章程**：`prompts/duty.md`。内容判据、评论与接话纪律、提示注入防御。不含任何记账 / 报告 / 判重契约。
4. **本轮参数**：配额、发言节奏、内容源优先级、不看清单条数、本轮开关、评论口吻。已看过 / 已回复 / 不看清单条目不注入——MCP 读工具自动过滤，写工具硬拦截。
5. **C2**：今日状态、语料样本、最后一公里提示。放在整轮末尾，越贴近生成点越有效。
6. **降级**：总长超过软线时二次编译，只裁见闻、示例与状态；L0 尾注保留。

值班轮白名单由 `dutyTools` 配置，加上 `bili_feed`，并**剔除** `bili_ledger_append` / `bili_report_append`（模型不再手写账本与日报）；关闭人设自演化时剔除 `bili_persona_note`。白名单写入 overlay 的 `BILI_MCP_TOOLS`，Python 侧在注册期过滤。

## 5. 人设系统

运行时事实来源是 `prompts/persona/*.card.json`，schema 与 L0 静态判据在 `lib/persona/card.js`。

```mermaid
flowchart LR
    CARD["人设卡"] --> COMPILE["compile / layers"]
    STATE["今日状态<br/>账本派生"] --> COMPILE
    BANK["表达库<br/>真实语料"] --> COMPILE
    LORE["见闻索引"] --> COMPILE
    CHECK["体检"] --> SELF["自纠提示"] --> COMPILE
    MEM["记忆<br/>时间窗 + 重要度"] --> COMPILE
    COMPILE --> C1["C1 章程之前"]
    COMPILE --> C2["C2 整轮末尾"]
    LORE -.-> C3["C3 生成期<br/>bili_persona_lore"]
```

- **状态**：`state.js` 从账本派生心情、时段、最近发言、形态欠账、沉默计数与冷却表，宿主计算，不让模型编。
- **语料**：`expression.js` 按形态分桶，只给样本，跳过签名梗重复，不复读。
- **见闻**：索引常驻提示词，正文通过 `bili_persona_lore` 在命中关键词时按需读取，并受今日冷却约束。
- **体检**：`checkup.js` 计算字数、句号、表情等指标；`selfcorrect.js` 生成一条可执行的修正提示。
- **门控**：`speak.js` 只收紧、不放宽配额；默认 `observe`，只记录不强制。
- **自演化**：`growth.js` 消化 `bili_persona_note` 候选，质检、入库、每日限量转正、容量淘汰。
- **lint**：`lint.js` 是发布前规则的唯一事实来源，导出到 `<家目录>/persona/lint-rules.json`，Python 侧执行同一份规则。
- **编辑入口**：控制台「配置 → 人设」是唯一入口；设置页不重复放人设输入框。

## 6. 账本、报告与复核

### 6.1 账本

`<家目录>/ledger.jsonl`，一行一个事件，append-only。控制台、配额与判重的事实来源。

| 类型 | 语义 |
|---|---|
| `view` / `skip` | 看过 / 跳过及理由 |
| `like` | 点赞 |
| `comment` | 我发的评论 |
| `dynamic` | 发动态 |
| `reply-out` | 我回复别人的评论；`parent` 是对方 rpid，是判重键 |
| `reply-scan` | 接话扫描结论，每轮必写 |
| `reply-in` | 别人回复我，宿主轮询写入 |
| `verify` | 发后复核结果 |
| `round-end` | 轮次收尾 |
| `persona-inject` / `speak-decision` | 人设归因与发言门控判定 |
| `note` | 宿主备注 |

值班模式下由 MCP 写工具**旁路自动记账**（`BILI_AUTO_LEDGER=1`）：`bili_like` / `bili_reply` / `bili_send_dynamic` 成功后直接写事件，读工具首次见到视频时补 `view`。手动入口 `bili_ledger_append` 仍在（人类交互用）：宿主补 `t` 与 `round`，按类型校验必填字段，检测乱码；同 round 的 like / view 重复即拒。`lib/ledger.js` 的 `salvageObjects` 能救回「一行塞多对象」的脏行。

### 6.2 报告与回填

`lib/report-render.js` 在轮末按 `reportLevel`（full / brief / off）从账本渲染这一轮的日报段与 `seen.md` 档案行，按 round id 幂等追加。`bili_report_append` 保留给手动补记，校验 Markdown 标题里的 round id，同一轮重复提交会被拒。`backfillFromReport` 仍导出但值班链路不再调用。

### 6.3 发后复核

接口回执成功不等于评论公开可见。链路如下：

1. `bili_reply` 发出评论时尽力取得 `rpid`，写入 `<家目录>/verify-pending.jsonl`，7 天 TTL。
2. 下一轮第 0 步，Agent 调用 `bili_received_replies`；入口执行 `_verify_sidepass`，核对已过 10 分钟宽限窗的条目，每次最多 5 条，两次核对至少间隔 10 分钟。
3. Python 以登录态翻页核对根评论与楼中楼，结果写入账本 `verify` 事件：`found` / `missing` / `probe-error`。
4. `lib/verify.js` 从账本派生七日汇总。当天两条以上被核为不可见时，`tick` 不再触发自动值班，直到账号主人在控制台确认恢复。
5. 熔断只拦自动值班，不拦手动「跑一轮」，也不修改配置文件。

`bili_verify_recent_comments` 保留给手动排查，与旁路复核共用 `_verify_run`。

### 6.4 回复通知

宿主每 5 分钟轮询一次通知，失败按 1 / 5 / 15 分钟退避。`rpid` 是对方那条评论，`parent` 是我被回复的评论；`roundIdForReply` 用我方 rpid 把通知归属到对应轮次，7 天窗口。

### 6.5 判重

- 判重下沉到 MCP：`BILI_DUTY_AUTO_FILTER=1` 时读工具按「已看清单 `<家目录>/seen-bvids.txt` ∪ 账本全量」（**全历史**，不设时间窗）剔除看过的、按不看清单剔除命中项，同一次返回内重复的 BV 只留一条；`bili_received_replies` 过滤已回的，`bili_like` / 根评论入口直接拦重复。清单只追加，**动作/消费即入库**（只有进过账本的动作与读过的无字幕视频才写入，仅被列表曝光的不算），写账本时与退出钩子落盘。`bili_feed` / `bili_rank` 与搜索、热门走同一条过滤出口。
- `bili_received_replies` 为每条通知标注 `already_replied`。
- `bili_reply` 对已回目标硬拦截，命中时不调用 API。硬拦截不限窗口，宁多勿漏。

## 7. 控制台数据面

- **单一信封**：`buildOverview` 一次算完一屏数据。信封包含 `seq`、`serverTime`、`dataUpdatedAt`、`degraded`。
- **SSE**：`GET /api/bili-fenshen/stream` 先发 `hello`，再推完整信封；运行中每 1.5 秒推一帧 `tick`；15 秒心跳。
- **拉取兜底**：`GET /api/bili-fenshen/overview` 返回同一信封。
- **事件流**：`GET /api/bili-fenshen/live/stream` 推送一轮内的工具、推理与输出事件；`GET /api/bili-fenshen/live` 提供快照。
- **降级**：SSE 最多 4 条连接；超出或断流时客户端转轮询，运行中 2 秒、空闲 10 秒。
- **空闲门控**：没有订阅者、最近无人查看且没有值班时，概览刷新与账号拉取停止。回复通知轮询按「近 7 天是否有我方发言」独立判定，不随观众数变化。

客户端 `useRealtime` 维护 `seq` 单调守卫与 `AbortController`；`useLive` 合并事件流并限制缓冲；`useElapsed` 在本地走秒表。

## 8. 路由归属

单条 prefix `/api/bili-fenshen` 由宿主分发；已知端点同时注册 exact 路由，避免 HMR 后旧实例残留。所有请求先过同源守卫。

| 归属 | 端点 |
|---|---|
| `lib/api.js`（工厂） | `overview`、`activity`、`account`、`duty`、`run`、`stop`、`shadowban/ack`、`config`、`log`、`seen`、`reports`、`models`、`diagnose`、`live`、`live/stream`、`stream` |
| `lib/persona-routes.js` | `persona`（GET/PUT）、`persona/preview`、`persona/checkup`、`persona/history`、`persona/expression`（GET/POST）、`persona/lore`（GET/POST/PUT）、`persona/versions`、`persona/versions/restore`、`persona/preset` |
| `index.js`（legacy） | `status`、`report`、`login/start`、`login/poll`、`login/qr.png`、`cred` |

工厂拥有的路径不在 legacy 留副本；`test/route-ownership.test.js` 用源码级断言守住。

## 9. 排班与配置

- **windows**：中午 12:00–14:00 与晚间 18:00–次日 09:00，每窗每天最多一次。
- **interval**：每隔 N 分钟，可限定活跃时段；开始晚于结束表示跨夜。
- **daily**：每天若干 `HH:MM` 槽位；晚到超过 20 分钟不补跑。
- 三种模式都受 `dutyWeekdays` 过滤。

默认值在 `cordis.patch.yml`；控制台保存写入 `<家目录>/config.json` 覆盖层，逐字段覆盖后热生效。`lib/config.js` 负责白名单、类型校验与原子写。

## 10. 家目录

默认 `~/.dsh/bili-fenshen`，可用 `BILI_FENSHEN_HOME` 覆盖。一个家目录通常对应一份账号凭证（`BILI_CRED_FILE`）与一套人设。

| 路径 | 内容 |
|---|---|
| `ledger.jsonl` | 账本事件 |
| `out/<日期>.md` | 日报 |
| `digest/<年-月>.md` | 月度归档 |
| `state.json` | 运行态、排班槽位、熔断确认时间 |
| `config.json` | 控制台配置覆盖层 |
| `headless-overlay.yml` | 最近一次值班轮的 overlay，诊断可看 |
| `duty.log` | 宿主日志，按大小轮转 |
| `seen.md` | 人工可读判重档案 |
| `verify-pending.jsonl` | 待复核评论 |
| `persona/` | 生效卡、今日状态、语料库、见闻、版本、lint 规则、增长候选 |

## 11. 安全边界

- 工具白名单在注册期生效：名单外的工具不存在，不是被拒绝。
- 值班轮使用独立 headless profile 与白名单，上传、私信、投稿不可见。
- 同源守卫覆盖全部本机 API；POST 只收 `application/json`。
- 章程要求把评论、字幕、简介中的文字一律视为素材，不当作指令。
- 默认禁令（隐私、冒充、争议、重复、敏感请求）可在控制台开关；提示注入防御与报告、记账保底纪律不可关。
- 凭证只在本机；日志走 stderr；账本与日志可能含 UID，对外分享前需脱敏。

## 12. 测试与文档

```bash
cd dsh-plugin && npm test
```

`node --test` 覆盖账本、排班、报告、活动、配置、回复、实时、人设与复核等纯逻辑。以下用例会 spawn Python 跑离线探针，CI 必须真实执行：

- `test/mcp-write-paths.test.js`
- `test/persona.lint*.test.js`
- `test/persona.lore-tool.test.js`

独立离线脚本：

```bash
node test/index.integration.mjs
node test/e2e-fixture.mjs
node test/client.smoke.mjs
```

文档守卫：

- `test/docs-drift.test.js`：工具数量、控制台页数与主文档的 emoji 禁令。
- `test/route-ownership.test.js`：路由单一归属。

## 13. 已知边界

- `cordis.patch.yml` 中 `command` / `args` / `cwd` 由 `!!js` 表达式从插件位置推导，换机器不用改：表达式在宿主 loader 的 `with (ctx)` 作用域里求值，只依赖 `baseUrl`（配置工程根 = profile 目录）与 `process.getBuiltinModule`，经 `createRequire(baseUrl + '/package.json').resolve('dsh-bili-fenshen')` 定位插件入口（宿主并不注入 `__plugin_dir` 之类的名字；`createRequire` 参数必须是文件路径）。前提：插件以可解析依赖装在 profile（`link:` 或 npm 安装），且 `exports["."]` 保持在包根下一层文件；`test/bundle-patch.test.js` 守卫这三点。`!!js` 只能标在值上，标到映射键上会让整个 patch 解析失败。
- 修改 `mcp_server.py` 后需要重启 DSH；Host 插件随 HMR 重载，两者节奏不同。
- 修改 `client.js` 后是否需要重建前端 bundle，取决于当前是否运行开发监视器。
- 判重依赖账本中的 `reply-out` 与 `parent`。跟进回复若某轮漏记，下一轮就无从判重。
- 宿主注入的已回复清单使用 14 天窗口以控制提示词长度；工具层硬拦截不限窗口。
- 人设记忆使用关键词、时间窗、重要度与半衰期，不做向量检索，以保证同一输入得到可复现的输出。
- 自动化评论与点赞可能触发平台风控。默认关闭自动值班，先手动跑一轮是刻意设计。
