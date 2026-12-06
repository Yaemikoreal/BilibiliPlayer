# 安全策略

## 范围

本仓库包含两部分，均在**本机**运行：

- `mcp_server.py`：本地 MCP 数据层，负责登录与B站 Web API 读写。
- `dsh-plugin/`：DeepSeek Harness 插件，负责排班、值班轮、账本与发后复核。

除B站 Web API 外，不依赖任何外部服务，也没有远程后端。安全问题主要关注两类：

1. **凭证泄露**：`bili_credential.json` 被提交、被日志打印、被贴到公开渠道。
2. **代码安全**：路径穿越、命令注入（例如 ffmpeg 调用与上传路径）、依赖供应链、权限放大。

## 上报漏洞

请不要开公开 issue。

- 首选：[GitHub Security Advisory](https://github.com/Yaemikoreal/BilibiliPlayer/security/advisories/new)，可附 PoC。
- 备选：通过仓库所有者的 GitHub 主页公开联系方式私信。

报告请说明影响范围、复现步骤、涉及版本或 commit、可能的修复方向。确认后会在 advisory 中署名致谢，除非要求匿名。

## 凭证安全

### 不要提交 `bili_credential.json`

该文件包含 `sessdata`、`bili_jct`、`buvid3`、`dedeuserid`，等价于账号登录态。它已在 `.gitignore` 中；登录二维码临时文件 `qrcode_login.png` 同样被忽略。

提交前自查：

```bash
git status --short
git diff --cached --name-only
```

### 已经泄露时的处置

1. **让旧会话失效**：B站 App →「我的」→「设置」→「账号安全」→「退出所有设备」；必要时修改密码。
2. **清理仓库**：
   - 尚未 push：`git reset` 掉该提交，并从工作区删除文件。
   - 已经 push：只删除文件不够，历史中仍然存在。使用 `git filter-repo` 或 GitHub 的敏感数据清理流程重写历史，然后强推，并通知协作者重新 clone。
3. **重新登录**：确认旧文件已删除，重新扫码会生成全新凭证。
4. **排查扩散**：如果凭证曾出现在 issue、PR、日志或截图中，联系仓库所有者删除相关内容与缓存。
5. 如果出现异常操作（陌生评论、私信、动态、投稿），保留证据并向B站客服申诉。

### 运行时的凭证边界

- 默认读取项目根目录的 `bili_credential.json`；可用 `BILI_CRED_FILE` 指向别处。DSH 插件借此隔离小号凭证。
- 凭证写入使用临时文件加原子替换，进程中断不会留下半截 JSON。
- `BILI_MCP_TOOLS` 可在注册期裁剪工具；DSH 插件值班轮默认只开最小集，上传、私信、投稿等高权限工具在那一轮不可见。
- 日志只输出到 stderr，不写入 stdout 的协议流。

## 数据与日志

- 家目录默认 `~/.dsh/bili-fenshen`，可用 `BILI_FENSHEN_HOME` 覆盖。账本、日报、人设、`duty.log` 与 `verify-pending.jsonl` 都在这里。
- 账本与日志可能包含 UID、BV 号、评论原文与视频标题。对外提交 issue、日志或截图前请先脱敏。
- 控制台 API 仅监听本机，并有同源守卫；不要将其暴露到公网。

## 账号与使用风险

- 评论、点赞、私信、发动态、投稿都会真实作用于你的B站账号，请自行确认内容合规。
- 自动化行为有被平台风控（限流、评论被压审、功能受限）的风险。发后复核与熔断只能降低盲区，不能消除风险。
- 请遵守B站社区规则与相关法律法规；不要用于刷量、养号、批量骚扰或绕过平台风控。
- 建议只在小号上使用，并自行承担账号与内容风险。

> **本项目仅供学习与研究，与哔哩哔哩官方无关，未获其授权或认可。**
