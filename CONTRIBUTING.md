# 参与贡献

仓库包含两部分：

- `dsh-plugin/`：DSH 插件「B站分身」，项目当前的重心。
- `mcp_server.py`：本地 MCP 数据层，插件与单独接入的客户端共用。

欢迎 issue 与 PR：新工具、接口变化适配、控制台修正、文案与文档都算贡献。

## 开始之前

- 有 Bug 或功能想法：先搜一遍 [现有 issue](https://github.com/Yaemikoreal/BilibiliPlayer/issues)，避免重复。
- 安全问题（凭证泄露、注入、权限放大等）：不要开公开 issue，走 [SECURITY.md](SECURITY.md) 的私密渠道。
- 不要提交 `bili_credential.json`、`qrcode_login.png` 或任何真实账号数据、日志、截图中的 UID。测试请用临时目录；插件侧把 `BILI_FENSHEN_HOME` 指向 `mkdtemp`。

## 开发环境

```bash
git clone https://github.com/Yaemikoreal/BilibiliPlayer.git
cd BilibiliPlayer

# Python 侧：3.10+，CI 使用 3.11
python3 -m venv .venv
source .venv/bin/activate          # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# 插件侧：纯 ESM，无第三方运行时依赖；npm test 需要 Node 18+（CI 使用 20）
cd dsh-plugin
npm test
```

运行侧只需要能访问B站 API 的网络。ffmpeg 仅在上传视频且未提供封面时需要。

## 测试

提交前请跑完：

```bash
# Python 语法检查（与 CI 的 python job 等价）
python -m py_compile mcp_server.py bili_login.py
python - <<'PY'
import ast, pathlib
for f in sorted(pathlib.Path('.').rglob('*.py')):
    if '.venv' not in f.parts and '__pycache__' not in f.parts:
        ast.parse(f.read_text(encoding='utf-8'), filename=str(f))
print('ok')
PY

# 插件单测
cd dsh-plugin && npm test
```

插件还有若干独立离线脚本，不在 `npm test` 的 glob 内，按需手动运行：

```bash
cd dsh-plugin
node test/index.integration.mjs     # 路由组合、工厂端点与 404 兜底
node test/e2e-fixture.mjs           # 账本 → /activity /seen /log 数据通路
node test/client.smoke.mjs          # client.js 可加载、槽位注册
node test/client.render-smoke.mjs   # 需要临时安装 react / react-dom（联网）
```

会真实调用B站接口的操作（登录、评论、投稿）不要写进自动测试。

## 代码风格

### Python

- 使用 Python 3.10+ 语法，不要引入 3.12+ 才支持的写法。
- 新工具一律用 `@_gated_tool()` 注册，不要用 `@mcp.tool()`；白名单门禁依赖这一层包装。
- 成功返回 `_ok({...})`，失败返回 `_err("原因", **上下文)`，结果是 JSON 字符串（`ensure_ascii=False`）。
- 工具函数必须有中文 docstring，写清参数、默认值与上限；上限用代码钳位显式表达。
- 不要把凭证写进返回值或日志；日志只走 `logging`（stderr），`print` 会污染 stdio 协议流。
- 批量请求保留现有请求间隔（0.3 至 1 秒）。

### Node.js

- 纯 ESM（`"type": "module"`），只 import Node 内置模块与宿主注入的依赖，不要新增 `dependencies`。
- 纯逻辑放 `lib/*.js` 并配单测；`index.js`（Host）只做装配与副作用，`client.js`（Client）只做 UI。
- 测试使用 `node:test` 与 `node:assert`；只有 `test/*.test.js` 会被 `npm test` 收进来。
- 涉及文件系统的测试必须先把 `BILI_FENSHEN_HOME` 指向临时目录。
- 面向用户的文案放 `locale/zh.json`、`locale/en.json`；领域术语按 [CONTEXT.md](CONTEXT.md) 的用词。

## 文档风格

- 不使用 emoji。
- 不写营销式表述：避免「强大」「一键」「30 秒上手」「优雅」这类形容词，直接说明行为、限制与失败情况。
- 数字以代码为准。工具数量、控制台页数由 `dsh-plugin/test/docs-drift.test.js` 守护；改动后同步根 README、插件 README 与 `docs/TOOLS.md`。
- 安装细节写进 [docs/INSTALL.md](docs/INSTALL.md)，README 只保留最短路径。
- 图片使用仓库内相对路径（`assets/`、`docs/demo/shots/`），不要外链图床。

## 添加或修改工具

1. 在 `mcp_server.py` 中用 `@_gated_tool()` 实现，docstring 写全参数、默认值与上限。
2. 更新 [docs/TOOLS.md](docs/TOOLS.md) 的对应分组；如果分组数量变化，同步根 README 的分组表。
3. 如果值班轮需要该工具，更新 `dutyTools` 默认值或章程中的说明；注意白名单是显式列表，旧配置不会自动获得新工具。
4. 跑 `python -m py_compile mcp_server.py` 与 `cd dsh-plugin && npm test`。

## 提交信息

仓库使用 Conventional Commits，描述用中文：

```text
<type>(<scope>): <中文描述>
```

- `type`：`feat` / `fix` / `docs` / `test` / `refactor` / `style` / `chore`
- `scope`：`mcp` / `host` / `client` / `charter` / `ledger` / `report` / `api` / `config` / `docs` 等

示例：

```text
feat(charter): 新增小号人设，供 personaPrompt 按路径加载
fix(host): 今日配额改按账本事件计数
test: e2e 脚本自清理临时目录
docs(plan): 修正账本轮转与 /seen 解析
```

一次提交只做一件事；描述写清改了什么、为什么，最好带上实际验证结论。

## PR 流程

1. Fork，从 `main` 拉分支：`git switch -c feat/your-thing`。
2. 按上面的测试清单在本地跑绿。
3. PR 描述使用仓库模板，说明动机、改动点、验证方式（贴命令与结果）与影响面。
4. 涉及控制台的改动附浅色与深色截图。
5. CI 会跑 Python 语法检查、离线互动投稿测试与插件 `npm test`；全绿后由维护者 review 合并。

新增依赖、改动凭证处理、修改白名单机制属于敏感改动，请在 PR 中单独说明原因。
