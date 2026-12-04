# 工具优化 / 重构讨论 · 2026-12-03

> **输入**：`docs/analysis/2026-12-02-review.md`（490 用例全绿，三处反馈缺口已修，发后复核待拍板）
> **目标约束**（owner 原话）：性能占用力求小 · 功能稳定完备 · 高效 · 用户体验优秀
> **方法**：只读代码 + 本机实测 + 真实家目录（`~/.dsh/bili-fenshen`）运行数据。**本文只讨论，未改任何代码。**
> **结论先行**：当前工具的问题不是「哪里坏了」，而是**在系统休眠期持续做无用功、在核心闭环上缺一块、以及真实运行已停摆 34 天**。建议**不做大拆分**，做四批「减法 + 收口」。

---

## 0-A. 实施记录（同日，owner 拍板后）

**拍板**：③ 有意歇号（不恢复自动值班，金丝雀排班不做）；④ 删除旧演示产物；其余按推荐。

| 批 | 做了什么 | 验收 |
|---|---|---|
| R1 占用 | `overviewHub.hasSubscribers()` / `lastViewAt`；2 秒文件巡检与账号刷新按「有观众」门控；账号刷新改为每 30 秒检查、缓存过 5 分钟才出网；`fetchAccount` 加 8 秒超时 | `test/realtime.test.js` 4 例 |
| R1 客户端 | `useRealtime` 不再持有 3 秒走时，交给 `Freshness` 叶子（页面隐藏停表） | render-smoke 全绿 |
| R1 CI | plugin job 安装 `requirements.txt`、设 `BILI_PYTHON`，并加「有 skip 即失败」的守卫；新增 `test/docs-drift.test.js`（工具数 / 页数 / TABS 与 README 对账） | 本地 `# skipped 0` |
| R2 闭环 | **方案 D 旁路复核**：`bili_received_replies` 入口 `_verify_sidepass` → `_verify_run`（与手动工具共用）→ 账本 `verify` 事件 → `lib/verify.js` → 概览红条 / 复核徽标；**熔断**：今天 ≥2 条不可见 ⇒ `tick` 不触发，`POST /shadowban/ack` 恢复（写 `state.shadowbanAckAt`）；`duty.md` 第 0 步加一句「你不需要做任何事」 | `mcp-write-paths` 新增旁路用例（全离线）；`verify.test.js` 6 例；`api.test.js` 新增 ack 用例；render-smoke 新增熔断 / 未熔断断言 |
| R3 体验 | `ConfirmModal` + `askConfirm()` 替掉 **7** 处原生 `confirm`（不是审查记的 3 处，也不是本文初稿的 6 处）；未就绪时「跑一轮」禁用并写明原因；保存条只在有未保存改动 / 刚失败时吸底；今日产出脚注贴底；状态条显示「排班已配」「上次运行 N 天前」「复核 x/y」+「开启自动值班」 | render-smoke 新增就绪 / 未就绪 / 休眠 / confirm 清零断言；`snapshot-console.mjs` 新增三个概览态可截图 |
| R4 收口 | 删除 legacy 里的 `POST /run`、`GET /log` 副本；人设 14 条端点整体迁 `lib/persona-routes.js`（`index.js` 少约 300 行，行为逐字保留）；新增 `test/route-ownership.test.js` 守单一归属 | `index.integration` / `e2e-fixture` 全绿；守卫经反向验证（把副本加回去会红） |
| 清理 | 删 3 份演示 HTML + 6 个注入/校验脚本 + 2 个 demo-data 模块；`package.json` 去掉 4 个 `demo:*` 脚本 | 无代码引用这些模块 |

**回归**：`npm test` **509 / 509**（改前 490）连跑 3 轮全绿、0 skip；`index.integration` / `e2e-fixture` / `client.render-smoke` / `client.smoke` 全绿；Python `py_compile` + 全量 AST 通过。

**有意没做（查证后收益不成立）**：
- **Python 常驻测试进程（§5.1）**：复查发现四个探针文件早已是「每文件 1–2 次 spawn」，本文初稿「9 处 spawn、占 60–80 秒」数的是文本出现次数（含只做 `find_spec` 的廉价探测），估错了。`lint-export` 的 22 秒是纯 Node + 本机同步 FS 延迟（实测单次 `rename` 362ms、`mkdir` 183ms），与 Python 无关。
- **Python 按需导入（§3.3）**：只能省约 0.3 秒（6%），不值得动 3000 行文件的导入结构。
- **`fetchJson` 统一（§4.5）**：两个调用点现在都带 8 秒超时，再抽一层没有行为收益。
- **`useAction` 合并（§6.3）**：写操作反馈已齐（人设页核对过，没有静默失败），纯收敛，留待下次动 client.js 时顺手做。

**没碰的**：金丝雀排班（owner 明确歇号）；`autoDuty` 仍为关；真实账号上一条评论都没发。旁路复核与熔断**只在离线用例里验证过**，第一次真实跑的时候请盯一眼概览的「复核 x/y」。

---

## 0. 一页纸

| 判断 | 依据 |
|---|---|
| **不建议大拆分** | 白皮书里的 `mcp_server.py` 拆包、`client.js` 拆 ESM、Pydantic 契约化，对四个目标都没有可测收益；`client.js` 拆分还受宿主 `__ModuleLoader__` 约束（见 §7） |
| **占用的真问题是「没人看也在跑」** | 宿主空闲期：每 2 秒 3 次 stat、每 5 分钟 2 个带 Cookie 的 B站请求（无超时）；控制台空闲打开时：每 3 秒整页重渲染一次（§3） |
| **稳定完备的真缺口只有一个** | 发后复核仍未接线；本机 `verify-pending.jsonl` 里 10-30 发出的 **12 条评论，复核结果 0 条**，且已过 7 天 TTL，永远核不了了（§4.1） |
| **最大的风险是休眠** | 最后一轮真实值班是 **2026-10-30**，`autoDuty=false` 但排班（每 60 分钟）仍配置着；之后一个多月的整改（Batch 0–3、12-02 修复）**都没有在真实账号上跑过**（§4.6） |
| **CI 有盲区** | 12-02 新增的 Python 写路径保命测试，在 CI 上**全部 skip**（CI 不装 Python 依赖），只在本地跑过（§4.2） |

**最值钱的三件事**：① 发后复核按「结构化旁路」接线；② 空闲期活动按「有人在看才做」收口；③ 恢复低频真实运行（金丝雀排班）。

**需要拍板**：见 §8（4 项）。

---

## 1. 目标 → 可验收指标

| 目标 | 指标 | 现状（实测） | 建议 |
|---|---|---|---|
| 性能占用小 | 宿主空闲（无控制台、无值班）出网请求数 | 每天最多 576 次 | **0** |
| 性能占用小 | 控制台空闲打开时的定时器唤醒 | 每 3 秒整页重渲染 | 0（只有 SSE 心跳） |
| 性能占用小 | MCP 进程启动耗时 | 4.5–5.1 秒/进程 | 接受（结构决定，见 §3.3） |
| 稳定完备 | 评论发出后被核验的比例 | 0 / 12 | 100%（滞后一轮内） |
| 稳定完备 | 保命逻辑在 CI 上执行 | Python 侧 0 个用例 | 全部执行 |
| 高效 | `npm test` 耗时 | 95 秒（490 例，其中 4 个 Python 探针文件占 75 秒） | 60–70 秒以内 |
| 高效 | 偶发红 | 两次审计都归因于「Python 探针挤占 CPU」 | 消除根因 |
| 体验优秀 | 主动作失败可见 | 12-02 已修 4 处 | 再加「事前拦截」 |
| 体验优秀 | 原生 `confirm` | **7 处**（审查记的是 3 处） | 0 |

---

## 2. 实测基线（2026-12-03，本机）

| 项 | 数值 | 怎么测的 |
|---|---|---|
| `npm test` | 490 pass / 0 fail，**94.8 秒** | 全量跑一遍 |
| └ 其中 4 个 Python 探针文件（单独跑） | 11.9 / 22.2 / 10.6 / 30.1 秒，合计 **74.8 秒** | 逐文件 `node --test` |
| `import mcp_server`（热缓存） | **4.5 / 5.0 / 5.1 秒** | 连跑 3 次 |
| ├ `mcp.server.fastmcp`（含 pydantic） | 1.86 秒 | `-X importtime` |
| ├ `bilibili_api`（含 aiohttp 1.68 秒） | 2.23 秒 | 同上 |
| `import './index.js'`（Node） | 277 毫秒 | 无宿主直载 |
| 值班轮耗时（18 轮） | p50 433 秒 / p90 1021 秒 / 最长 1660 秒 | 账本 `round-end` |
| 轮次退出码 | 0 ×15、`null` ×2、`timeout` ×1 | 账本 `round-end` |
| 最后一轮 | 2026-10-30 16:58（本地），code 0，608 秒 | `state.json` |
| 账本规模 | 295 行 / 84 KB | `ledger.jsonl` |
| 待复核 | 12 条（全部来自 10-30），带复核字段的 0 条 | `verify-pending.jsonl` |

---

## 3. 性能占用：把「没人看也在做」的事停掉

### 3.1 宿主空闲期的 5 个定时器

| 定时器 | 周期 | 做什么 | 空闲时是否必要 |
|---|---|---|---|
| `hubPoll`（`index.js`） | 2 秒 | 对账本/状态/配置 3 次 `statSync`，变了才重算概览 | **不必要**——没有订阅者时算了也没人收 |
| `heartbeat` | 15 秒 | 检查子进程是否消失 | 必要（成本 ≈ 0） |
| `tick` | 60 秒 | 排班判定（`autoDuty` 关时直接返回） | 必要 |
| `replyPollTimer` | 5 分钟 | 拉回复通知；无凭证 / 近 7 天无发言则跳过；8 秒超时 + 退避 | 设计合理，保留 |
| `acctTimer` | 5 分钟 | `accountForOverview({force:true})` → `nav` + `relation/stat` 两个**带 Cookie** 请求 | **不必要**——只为概览信封里的账号卡服务，没人打开控制台也在打 |

`acctTimer` 还有第二个问题：`lib/account.js` 的 `fetchAccount` **没有超时、没有 AbortSignal**（只靠 undici 默认的 300 秒兜底），而 `fetchReplyNotifs` 在 10-28 已经加了 8 秒硬超时。这正是 12-02 审查在客户端修掉的「请求没有超时」同类问题，宿主侧还留着。

**改法**（三处，都很小）：
1. `lib/realtime.js` 暴露一个 `hasSubscribers()`（内部已有 `subscribers` Set，只缺访问器）。
2. `hubPoll` 与 `acctTimer` 的回调开头加 `if (!overviewHub.hasSubscribers() && !running) return`。
3. `fetchAccount` 加 `signal: AbortSignal.timeout(8000)`，与 `fetchReplyNotifs` 同口径。

**效果**：空闲期出网请求从每天最多 576 次降到 0；`hubPoll` 的每天约 13 万次 stat 降到 0。对一个小号工具来说，「不值班时对 B站零请求」本身就是风控收益。

### 3.2 控制台：`now` 状态放在了页面根部

`useRealtime`（`client.js:818-835`）持有一个每 3 秒 `setNow` 的状态，而 `useRealtime` 在 `ConsolePage`（`:3948`）顶层调用。结果是：**只要控制台开着，哪怕完全空闲，整棵页面树每 3 秒重渲染一次**。而 `now` 的唯一消费者是 `ageMs` → `Freshness` 这一个叶子徽标（阈值 15 秒 / 60 秒）。

**改法**：把走时放进 `Freshness` 自己的 `useEffect`（它只需要「N 秒前」文案），`useRealtime` 不再返回会变的 `ageMs`；顺手在 `document.hidden` 时停表。运行中的 1 秒秒表（`useElapsed`，`:1178`）本来就只在运行详情子树里，不用动。

### 3.3 MCP 进程启动 4.5–5.1 秒：接受，不做大功

- 结构性的 90% 来自 `FastMCP`（pydantic）与 `bilibili_api`（aiohttp），白名单门禁只省注册、不省 import。
- 能省的只有按需导入：`login_v2`（实测 0.28 秒）、`video_uploader`、`session`、`favorite_list` 等**非值班工具专用**的模块挪进函数体，约省 0.3 秒。
- 对一轮值班（p50 7 分钟）来说 5 秒只占 1%，**不值得为值班轮优化**；它真正拖慢的是测试套件（见 §5.1）和「一键诊断」里的 MCP 连接项。

### 3.4 小项

- `effCfg()`（`index.js:456`，15 处调用）每次同步读 `config.json`。量很小，但可以按 `(size, mtime)` 缓存，与账本读器同一思路。
- `hubPoll` 与 `fs.watch` 是双保险，保留一个即可（改动面大，优先级低）。

---

## 4. 稳定完备

### 4.1 发后复核：建议不走方案 B，走「结构化旁路」（方案 D）

12-02 审查给了 A（宿主轮末代跑）/ B（进白名单 + 章程加一步）/ C（手动按钮）。**B 的问题在于它靠模型自觉**：多占一个工具位、多一轮模型回合、多一次出网，而项目自己的核心哲学是「结构上杜绝，不靠纪律」（`ARCHITECTURE.md` §9：宿主算判重，不让 Agent 自觉）。章程写了「每轮必做接话扫描」，所以才有专门补的「缺 `reply-scan`」兜底——再加一步「轮末自查」，大概率也要再补一个兜底。

**方案 D（旁路复核）**：
1. **Python 侧**：`bili_received_replies`（章程第 0 步，每轮必调）入口处顺带执行 `_verify_due(limit=5)`——把 `verify-pending.jsonl` 里超过 10 分钟宽限窗的条目拿去核对（复用 `bili_verify_recent_comments` 已有的翻页逻辑），结果**直接由 Python 写账本**（`type:'verify'`，带 `bvid/rpid/visible`，round id 取 `BILI_FENSHEN_ROUND_ID`），核对过的从 pending 移除。
2. **宿主侧**：`lib/overview.js` 从账本派生 `shadowban: {invisible, checked, lastAt}`（7 天窗口）。
3. **控制台**：`Banner` 新增红条「近 7 天 N / M 条评论发出后不可见（疑似压审）」，活动页对应评论打标。
4. **章程**：只加一句说明工具结果里会出现 `verify` 块、**不需要模型做任何事**。

| 对比 | 方案 B | 方案 D |
|---|---|---|
| 工具位 | +1 | 0 |
| 模型回合 / token | +1 次/轮 | 0 |
| 可靠性 | 依赖模型执行与如实记账 | 结构保证 |
| 出网 | 每轮 +1（无论有没有待核） | 只有待核条目才发，≤5 次/轮 |
| 发现延迟 | 滞后一轮 | 滞后一轮（同） |
| 改动量 | 2 行 + 章程一节 | Python 约 60 行 + overview 约 10 行 + 横幅 + 用例 |

**边界说明**：方案 D 不违反「宿主不发起 B站写请求」——它是只读核对，且发生在值班轮的 MCP 进程内；宿主只读账本。

**立刻可做的一件事**：本机 12 条待核已过 TTL，核不了了；接线后先手动跑一轮验证链路。

### 4.2 CI 盲区：Python 保命测试在 CI 上全部 skip

四个 Python 探针测试文件（`mcp-write-paths` / `persona.lint` / `persona.lint-export` / `persona.lore-tool`，共 9 处 spawn）在找不到「装了 `bilibili_api` + `mcp` 的 Python」时整体 skip。CI 的 plugin job 只 `npm test`，python job 只做 AST 解析——**所以 11-18 审计点名、12-02 补上的「账本校验 / 判重硬拦截 / TTL」用例，从来没在 CI 上跑过**。

**改法**：plugin job 加一步 `pip install -r ../requirements.txt` 并设 `BILI_PYTHON=$(command -v python3)`；或者把这几个文件挪到 python job 跑。验收标准：CI 日志里这四个文件的 skip 数为 0。

### 4.3 路由双写：两份实现，形状不同

`ARCHITECTURE.md` §5.2.6 自己把它标成「读代码最容易踩的坑」：`/run`、`/log`、`/report`、`/status` 在 `index.js:1901-1960`（legacy）和 `lib/api.js`（工厂）各有一份，`dispatch`（`index.js:2267-2272`）先给工厂、工厂没结束响应才落 legacy。两个问题：
- **改接口时改错份**：审查和文档都提醒过，但提醒不是防线。
- **legacy 分支什么时候会走到？** 只有工厂 handler 抛在写响应之前——而工厂顶层 try/catch 会 500 结束响应。也就是说 legacy 的这几个分支**要么是死代码，要么只在「工厂半死」时被触发**，两种情况都不该靠 `headersSent` 隐式决定。

**改法**：工厂拥有的路径从 legacy 删除；如果需要「实时中枢启动失败」时的降级，写成一个显式的 `apiHealthy()` 分支并打日志。配一个 `test/api.test.js` 用例：每个 `FACTORY_PATHS` 路径在 legacy 里不得再有处理分支。

### 4.4 一次未解释的超时轮

账本里唯一一次 `code=timeout`（10-29 02:41）的 `durationMs` 是 **1659.8 秒**，而硬超时是 1200 秒——多出 7.7 分钟。可能是当时环境变量覆盖了 `BILI_FENSHEN_ROUND_TIMEOUT_MS`、也可能是 `currentRoundAt` 与定时器起点的口径差。只有一个样本，不下结论，但建议用故障注入复现一次「超时 ⇒ 强杀」并断言 `durationMs ≤ 超时 + 10 秒`。

### 4.5 宿主侧网络调用的超时口径

| 调用 | 超时 | 退避 |
|---|---|---|
| `fetchReplyNotifs` | 8 秒 | 1 → 5 → 15 分钟 |
| `fetchAccount` | **无** | 无（5 分钟后照常再发） |
| 模型能力查询 | 5 秒 | — |

建议统一成一个 `fetchJson(url, opts, timeoutMs)` 小工具，三处共用。

### 4.6 休眠才是最大的稳定性风险

`autoDuty=false`、`dutyIntervalMinutes=60`、`perDay=120`——排班配好了，总开关关着，从 10-30 至今 **34 天**没有一轮真实值班。11-18 审计已经提过「先确认是有意歇号还是双层开关误会」，至今没有结论。这期间合入的 Batch 0–3 整改（venue 剧场、lint 基线、异步 I/O、verify 自记账）与 12-02 的客户端修复，**都没有被真实账号验证过**。

建议：不讨论「开不开」，讨论「怎么低风险地开」——
- 先接发后复核（§4.1），否则第一轮真实运行又是盲发；
- 用金丝雀排班：`daily` 模式每天 1–2 个槽位、`commentsPerRound=1`、`likesPerDay=5`，跑 3–5 天看 `verify` 结果与日报，再逐步放量；
- 控制台把「自动值班已关闭，排班已配置」做成一个明确状态 + 一键开关（§6.5），避免「配了排班却没在跑」的误会。

---

## 5. 高效

### 5.1 测试套件：95 秒里约四分之三是 4 个 Python 探针文件

490 个用例 94.8 秒，其中 4 个 Python 探针文件单独跑就要 74.8 秒（`persona.lore-tool` 30.1 秒、`persona.lint-export` 22.2 秒、`mcp-write-paths` 11.9 秒、`persona.lint` 10.6 秒）。它们共 9 处 `spawnSync(python)`，每次先付 4.5–5 秒的 import 成本，再干活。全量并行时这几个进程互相挤占 CPU——**这正是两次审计偶发红的根因**：11-18 的「spawn 立即退出」用例被挤到超时、12-02 的「fetchJson 挂起」用例定时器被拖慢，处理方式都是放宽断言。放宽断言是在治症状。

**改法**：一个 `test/lib/python-worker.mjs`——每个测试文件只起**一个**常驻 Python 进程（stdin 喂脚本、stdout 回 JSON），同文件内所有断言复用。`node --test` 按文件分进程，所以启动次数从 9 次降到 4 次（约省 20–25 秒）；更关键的是 CPU 尖峰变平，之前放宽的两处断言可以收回原值。`persona.lint-export` 只有 1 次 spawn 却要 22 秒，说明瓶颈不只在启动——需要再看它在 Python 里做了什么（可能是对 52k 语料做全量规则评估），那是另一项优化。
**验收**：`npm test` 总耗时降到 60–70 秒以内；把 `fault-injection` 的 4 秒窗与 `diagnose` 的 2 秒上界改回原值后连跑 5 轮全绿。

### 5.2 文档漂移：放进 `node --test`，零成本

采纳 12-02 的建议 #4，但不另起脚本、不动 CI：新增 `test/docs-drift.test.js`，断言 ① `grep -c '@_gated_tool'` 等于根 README 徽章数字；② `client.js` 的 `TABS.length` 等于 README 页数。它自然落在 `npm test` 的 glob 里，漂移当天就红。

### 5.3 值班轮本身：不用动

p50 7 分钟、p90 17 分钟，对 60 分钟间隔足够；MCP 启动 5 秒占一轮的 1%。真正的耗时在模型侧（`glm-5.3-flash` 的回合延迟），不在本仓库可控范围。

### 5.4 演示产物：v3 时代的三份静态 HTML

`dsh-plugin/` 根下有 `console-demo.html`（44 KB）、`console-demo-v3.html`（227 KB）、`persona-studio-demo.html`（69 KB），加上 6 个 `inject-*` / `verify-*` 脚本和 2 个 `lib/*demo-data.mjs`。它们不在 `package.json` 的 `files` 里，**零运行时成本**，但：内容停在 10-27（控制台已是 v4），`console-demo.html` 是 v2 产物；与 12-02 已在用的 `snapshot-console.mjs`（读真实 `client.js`）功能重叠。
建议：以 `snapshot-console.mjs` 流水线为准，三份 HTML 与注入脚本迁到 `docs/demo/`（README 的截图引用在那里）或删除；`package.json` 的 4 个 `demo:*` 脚本一并清掉。

---

## 6. 用户体验

### 6.1 从「失败后告诉我」到「事前拦住」

12-02 修好了四个「点了没反应」。再往前一步：概览的「跑一轮」在 `health` 显示未就绪（未登录 / 无 CLI / 无模型）时**禁用并直接写出原因**，旁边给「去看第 N 项诊断」的跳转。用户不用先失败一次再读回执条。自动值班的开关同理。

### 6.2 `ConfirmModal`：是 7 处，不是 3 处

审查记了 3 处（中止 / 恢复默认 / 回滚），实际还有 4 处在人设页（语料软删 / 彻底删除 / 见闻软删 / 见闻彻底删除，`client.js:2253-2343`）。`LoginModal` 的焦点陷阱抽出来一次替换 6 处；「彻底删除」这一类用红色确认按钮 + 需要输入名称二次确认，与「软删除」拉开视觉差距。

### 6.3 写操作反馈：已经齐了，可以合并

核对了人设页的全部写操作（切预设 / 存卡 / 回滚 / 语料与见闻增删改），都有 `busy` + `try/catch` + 文案回写，**没有再发现静默失败**。12-02 修的四处（跑一轮 / 中止 / 自动值班 / 保存配置）用的是另一套写法。建议合并成一个 `useAction()`（busy / 禁用 / 失败文案 / `aria-live`），以后新加写操作不会再漏——这是收敛，不是补洞。

### 6.4 采纳审查的两条打磨项

- 设置页保存条改为「有未保存改动才吸底」；
- `bf-card-foot` 用 `margin-top:auto` 贴底，消掉「最近一条」只有一行时的空档。

### 6.5 「没在跑」要看得见

概览状态条在 `autoDuty=false` 且排班已配置时，明确显示「自动值班已关闭 · 排班：每 60 分钟」并给开关；距离上一轮超过 7 天时补一句「上次运行：N 天前」。当前这类状态靠用户自己读设置页。

### 6.6 压审可见（依赖 §4.1）

接线后在概览红条、活动页评论行、日报三处同时可见；日报里把被核验为不可见的评论标出来，方便主人手动复核。

---

## 7. 重构裁决

| 候选 | 裁决 | 理由 |
|---|---|---|
| `mcp_server.py` 拆成 `bili_mcp` 包 | **缓** | 运行时零收益；Python 侧刚有 4 个离线用例，覆盖不足以支撑 3000 行的机械搬迁；`cordis.patch.yml` 与文档都指向单文件。等 Python 侧有独立单测体系后再做 |
| `client.js` 拆多文件 ESM | **不做** | 宿主通过 `window.__ModuleLoader__.load({factory(require)})` 加载，约束是「只 `require('react')`」；多文件是否被宿主 loader 支持未知，风险大于收益。单文件已按 §0–§10 分节，够用 |
| Pydantic 契约化 | **不做** | FastMCP 已对类型参数做校验；项目约定是代码钳位（`max(1, min(num, 100))`）；收益是文档性的 |
| `index.js` 改 `createHost(deps)` 工厂 | **缓** | 能解决「测试必须先设环境变量再 import」的坑，但 2391 行全动、风险高。先做下面两项增量 |
| 路由去重（§4.3） | **做** | 消除双写，改动集中在 `index.js:1901-1960` 与 `dispatch` |
| 人设路由（`index.js:1967-2170`）迁到 `lib/persona-routes.js`（依赖注入） | **做，排在路由去重之后** | 约 200 行纯「请求 → lib 调用」，与 `lib/api.js` 同构，机械迁移 |
| 定时器按订阅者门控（§3.1） | **做** | 三处小改，空闲期出网归零 |
| 演示产物清理（§5.4） | **做** | 只动仓库布局，零运行时影响 |
| 白皮书 Phase 3（多模态 / 多账号 / 直播弹幕 / Webhook） | **不做** | 核心闭环 34 天没跑过；在休眠系统上加功能面只会扩大未验证面。先把主循环跑起来 |

---

## 8. 建议顺序与验收

| 批 | 内容 | 涉及文件 | 验收 |
|---|---|---|---|
| **R1 · 止损** | §3.1 定时器门控 + `fetchAccount` 超时；§3.2 `Freshness` 走时；§4.2 CI 装 Python 依赖；§5.2 文档漂移用例 | `index.js`、`lib/realtime.js`、`lib/account.js`、`client.js`、`ci.yml`、新增 1 个测试 | 空闲 1 小时抓包无 B站请求；控制台空闲无 3 秒重渲染；CI 日志 Python 用例 skip=0；`npm test` 492+ |
| **R2 · 闭环** | §4.1 方案 D 接线 + 横幅；§5.1 Python 测试常驻进程 | `mcp_server.py`、`lib/overview.js`、`client.js`、`prompts/duty.md`、`test/lib/python-worker.mjs` | 离线用例：pending 过宽限窗 ⇒ 账本出现 `verify` 事件、不可见 ⇒ 横幅红；Python 启动次数 9 → 4；两处放宽的断言收回后 5 轮全绿 |
| **R3 · 体验** | §6.1 事前拦截；§6.2 `ConfirmModal` ×6；§6.3 `useAction`；§6.4 两条打磨；§6.5 状态可见 | `client.js` | render-smoke 新增「未就绪时跑一轮被禁用且写明原因」；全文件 `window.confirm` 计数为 0 |
| **R4 · 收口** | §4.3 路由去重；人设路由外迁；§4.5 统一 `fetchJson`；§5.4 演示产物；§3.3 按需导入 | `index.js`、`lib/api.js`、`mcp_server.py`、仓库布局 | `api.test.js` 新增「工厂路径在 legacy 无分支」；`import mcp_server` 降到 4 秒左右 |
| **并行 · 恢复运行** | §4.6 金丝雀排班（**在 R2 之后**） | 只改配置 | 连续 3–5 天日报 + `verify` 全部可见 |

---

## 9. 需要 owner 拍板

1. **发后复核走 D 还是 B**：D 是结构保证、零工具位，改动约 60 行 Python；B 是审查原案，改动最小但靠模型自觉。本文推荐 D。
2. **核验为不可见之后怎么办**：只报红（最小）；还是加「熔断」——同一天 ≥2 条不可见时 tick 跳过值班，概览给「一键恢复」（不改用户的 `config.json`）。推荐后者，但属于产品决策。
3. **是否恢复自动值班**：34 天休眠是有意歇号，还是开关误会？如果是前者，R1–R4 的优先级都要降一档；如果是后者，建议按金丝雀排班来。
4. **演示产物去留**：三份 HTML + 6 个脚本迁 `docs/demo/`、删除，或保留现状。

---

*讨论：WorkBuddy（Agent 模式，只读未改码）。复测命令：`cd dsh-plugin && npm test`；Python 启动计时见 §2。*
