# 安装与配置

本仓库有两种用法：

| 用法 | 适合 | 入口 |
|---|---|---|
| DSH 插件「B站分身」 | 想让 Agent 按章程与人设运营一个小号 | [dsh-plugin/](../dsh-plugin/) |
| 单独接入 MCP 客户端 | 只想在 Claude Code / Cursor / Cline 等客户端里调用B站工具 | `mcp_server.py` |

两种用法共用同一份凭证与同一个 Python 环境。插件方式会额外生成家目录数据，单独接入不会。

## 0. 环境要求

| 项 | 要求 | 说明 |
|---|---|---|
| Python | 3.10+ | 代码使用 PEP 604 联合类型标注，3.9 无法解析 |
| 网络 | 能访问B站 API | 搜索、评论、字幕、登录都依赖B站 Web API |
| DSH | 桌面版，含 `dsh` CLI | 仅插件方式需要 |
| Node.js | 18+ | 仅开发与运行插件测试需要；MCP Server 本身不需要 |
| ffmpeg | 可选 | 仅在「上传视频且未指定封面」时用于截帧 |
| MCP 客户端 | 支持 stdio | 单独接入方式使用 |

验证版本：

```bash
python --version      # Windows 也可用 py -3 --version
python3 --version     # macOS / Linux
node --version
```

## 1. 克隆与 Python 环境

```bash
git clone https://github.com/Yaemikoreal/BilibiliPlayer.git
cd BilibiliPlayer
```

Windows（PowerShell）：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

macOS / Linux：

```bash
python3 -m venv .venv
./.venv/bin/python -m pip install --upgrade pip
./.venv/bin/python -m pip install -r requirements.txt
```

不需要激活虚拟环境；后续配置一律使用 venv 中解释器的绝对路径，避免客户端找错 Python。

## 2. 安装 DSH 插件

### 2.1 修改挂载路径

编辑 `dsh-plugin/cordis.patch.yml`，把 `command`、`args`、`cwd` 三处绝对路径改成你的项目位置：

```yaml
command: <项目路径>/.venv/Scripts/python.exe   # macOS / Linux 用 .venv/bin/python
args:
  - <项目路径>/mcp_server.py
cwd: <项目路径>
```

`index.js` 侧的路径会从插件位置自动推导，不需要改。

### 2.2 安装与重启

```bash
dsh plugin --profile desktop add link:<项目路径>/dsh-plugin
```

重启 DSH。左侧栏出现「B站分身」后，打开控制台。

### 2.3 登录

点右上角「重新扫码」，用B站 App 扫码并确认。建议选择长期登录。凭证写入项目根目录的 `bili_credential.json`，已在 `.gitignore` 中。

### 2.4 安装自检

先在控制台「配置 → 模型与环境」点「一键诊断」，或到 DSH 设置页的「B站分身」卡片点「安装自检」。检查项包括 Python 解释器、依赖、MCP Server 文件、MCP 连接、登录凭证、dsh CLI、headless profile、家目录可写、模型可用与控制台路由。

诊断全部通过后，点「跑一轮」做一次手动值班。确认账本、日报与活动页都有数据，再考虑打开自动值班。

### 2.5 自动值班

默认关闭。到「配置 → 值班节奏」打开自动值班，并选择排班方式：

- 谷时窗口：中午 12:00–14:00 与晚间 18:00–次日 09:00，每窗每天最多一次。
- 固定间隔：每隔 N 分钟，可限定活跃时段；开始时间晚于结束时间表示跨夜。
- 每天指定时间：最多 8 个 `HH:MM` 槽位。

三种方式都支持星期过滤。

## 3. 单独接入 MCP 客户端

适用于只想使用 35 个 MCP 工具、不需要控制台与值班能力的场景。

统一原则：`command` 指向项目 venv 中的 Python 绝对路径，`args` 指向 `mcp_server.py` 的绝对路径。

### Claude Code

在项目根目录创建 `.mcp.json`：

macOS / Linux：

```json
{
  "mcpServers": {
    "bilibili-mcp": {
      "command": "/path/to/BilibiliPlayer/.venv/bin/python",
      "args": ["/path/to/BilibiliPlayer/mcp_server.py"]
    }
  }
}
```

Windows（使用双反斜杠或正斜杠）：

```json
{
  "mcpServers": {
    "bilibili-mcp": {
      "command": "E:/path/to/BilibiliPlayer/.venv/Scripts/python.exe",
      "args": ["E:/path/to/BilibiliPlayer/mcp_server.py"]
    }
  }
}
```

### Cursor / Cline

在客户端的 MCP Server 设置中新增一项：

- 传输方式：`stdio`
- `command`：venv 中的 Python 绝对路径
- `args`：`mcp_server.py` 的绝对路径

### OpenClaw / mcporter

```bash
npx mcporter config add bilibili-mcp "/path/to/BilibiliPlayer/.venv/bin/python /path/to/BilibiliPlayer/mcp_server.py"
```

Windows 使用 `.venv/Scripts/python.exe` 的绝对路径。

### 中文与编码

如果日志或返回值出现乱码，在 MCP 配置里增加环境变量：

```json
{
  "mcpServers": {
    "bilibili-mcp": {
      "command": "/path/to/BilibiliPlayer/.venv/bin/python",
      "args": ["/path/to/BilibiliPlayer/mcp_server.py"],
      "env": { "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8" }
    }
  }
}
```

### 工具白名单

`BILI_MCP_TOOLS` 是逗号分隔的工具名单。未设置时注册全部 35 个工具；设置后名单外的工具不会注册，模型看不见。

```json
{
  "mcpServers": {
    "bilibili-mcp": {
      "command": "/path/to/BilibiliPlayer/.venv/bin/python",
      "args": ["/path/to/BilibiliPlayer/mcp_server.py"],
      "env": {
        "BILI_MCP_TOOLS": "bili_hot_videos,bili_search,bili_subtitle,bili_comments"
      }
    }
  }
}
```

## 4. 登录（单独接入方式）

### 让 AI 登录

1. 确认客户端能看到 `bili_login` 等工具。
2. 对 AI 说「登录B站」。
3. AI 调用 `bili_login`，返回二维码 base64、本地 PNG、终端二维码与扫码 URL。
4. 用B站 App 扫码并在手机上确认。
5. AI 轮询 `bili_login_check`，状态变为 `done` 后凭证自动保存。

凭证过期或换号：调用 `bili_login(force=true)`。

### 命令行登录

```powershell
# Windows
.\.venv\Scripts\python.exe bili_login.py
```

```bash
# macOS / Linux
./.venv/bin/python bili_login.py
```

按终端提示扫码，凭证写入同一份 `bili_credential.json`。

### 凭证说明

| 项 | 说明 |
|---|---|
| 默认路径 | 项目根目录 `bili_credential.json` |
| 覆盖方式 | 环境变量 `BILI_CRED_FILE` |
| 内容 | `sessdata`、`bili_jct`、`buvid3`、`dedeuserid` |
| 写入 | 临时文件加原子替换，中断不会留下半截 JSON |
| 版本控制 | 已在 `.gitignore` 中，不要提交或分享 |

泄露处置见 [SECURITY.md](../SECURITY.md)。

## 5. 安装 ffmpeg（可选）

只影响「上传视频但没有传 `cover_path`」这一条路径。此时会截取第 3 秒画面作为封面，失败回退第 0 秒；两帧都失败则需要手动指定封面。

```powershell
# Windows
winget install Gyan.FFmpeg
```

```bash
# macOS
brew install ffmpeg

# Debian / Ubuntu
sudo apt install ffmpeg

# Fedora
sudo dnf install ffmpeg
```

安装后确认 `ffmpeg -version` 在同一终端环境可用。

## 6. 验证安装

```bash
python -m py_compile mcp_server.py bili_login.py
cd dsh-plugin && npm test
```

无输出或全部通过即正常。

用 MCP Inspector 单独检查 Server：

```powershell
# Windows
npx @modelcontextprotocol/inspector .\.venv\Scripts\python.exe mcp_server.py
```

```bash
# macOS / Linux
npx @modelcontextprotocol/inspector ./.venv/bin/python mcp_server.py
```

在 Tools 面板中应看到 `bili_*` 工具。未设置白名单时为 35 个。

## 7. 常见故障

**`ModuleNotFoundError: No module named 'mcp'` 或 `bilibili_api`**

客户端使用的不是装了依赖的解释器。把 `command` 改成项目 `.venv` 中的 Python 绝对路径。

**Windows 提示禁止运行脚本**

执行 `Set-ExecutionPolicy -Scope Process Bypass` 后重试；或直接使用 `.\.venv\Scripts\python.exe`，不激活环境。

**`python` 命令不存在或版本过低**

Windows 试 `py -3`；macOS / Linux 试 `python3`。版本必须不低于 3.10。

**路径中有空格导致启动失败**

把项目放在无空格路径，或在 `args` 中保留完整绝对路径，不要自行拼接。

**客户端重启后工具消失**

确认配置文件在客户端读取的位置；修改后重启客户端。WSL 或远程场景要保证 MCP Server 与客户端在同一环境。

**上传视频报「未找到 ffmpeg」**

安装 ffmpeg 并确认 `ffmpeg -version` 在同一终端可用；或在调用时传 `cover_path`。

**登录相关错误**

- `no_session`：扫码会话在内存中，进程重启后丢失，重新调用 `bili_login`。
- `already_logged_in`：已有有效凭证，换号请传 `force=true`。
- 其他接口报错：先用 `bili_check_credential` 验活，再降低频率重试。

**插件装好但控制台没有「B站分身」**

先跑一键诊断；再确认 `cordis.patch.yml` 三处路径、DSH 版本与 `dsh` CLI 是否正常。修改 `mcp_server.py` 后需要重启 DSH。

## 8. 卸载

```bash
# 删除虚拟环境与凭证
rm -rf .venv bili_credential.json qrcode_login.png

# 移除插件（具体子命令见 dsh plugin --help）
dsh plugin --help

# 删除家目录数据（账本、日报、人设与日志）
rm -rf ~/.dsh/bili-fenshen
```

卸载前请确认凭证已经失效：B站 App 中退出所有设备，或重新扫码登录。
