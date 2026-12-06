# 工具参考

`mcp_server.py` 以 FastMCP（stdio）注册 35 个工具。所有工具都通过 `@_gated_tool` 注册；`BILI_MCP_TOOLS` 未设置时全量注册，设置后名单外的工具在注册期就不存在，模型也看不见。

统一返回约定：成功为 `_ok({...})`，失败为 `_err("原因", **上下文)`，返回值是 JSON 字符串（`ensure_ascii=False`）。参数上限由代码钳位，不以文档为准。

## 登录与凭证（3）

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_login` | 生成B站扫码登录二维码 | 返回 base64 图片、本地 PNG、终端二维码与扫码 URL，180 秒有效；`force=true` 强制换号 |
| `bili_login_check` | 轮询扫码状态 | 手机确认后返回 `done`，凭证原子写入本机 |
| `bili_check_credential` | 校验当前凭证 | 返回 UID、用户名等登录状态 |

## 内容采集（6）

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_search` | 搜索视频 | `order` 支持综合、播放量、最新、弹幕，最多 50 条 |
| `bili_comments` | 获取热门评论 | 按点赞排序，含子评论，最多 100 条 |
| `bili_subtitle` | 获取 AI 字幕 | 语音转文字全文，适合让模型基于原文判断 |
| `bili_danmaku` | 获取弹幕 | 最多 1000 条，按时间顺序分页获取 |
| `bili_video_info` | 视频详情 | 播放量、评论数、收藏数、标签等 |
| `bili_crawl` | 批量采集 | 搜索 + 每条视频的评论 + 字幕，一次调用拿全 |

## 内容发布（5）

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_send_dynamic` | 发布图文动态 | 支持 @、表情、话题与定时发布，最多 9 张图 |
| `bili_upload_video` | 上传单 P 视频 | 标题、简介、分区、标签、封面、转载来源；未给封面时截取第 3 秒，失败回退第 0 秒 |
| `bili_upload_video_multi` | 上传多 P 或互动视频 | 逐 P 指定标题；传入 `choices` 可在各分 P 结尾展示原生选项 |
| `bili_send_opus` | 发布图文长内容 | 以动态形式发长图文，不是独立专栏 |
| `bili_video_zones` | 查询分区 ID | 投稿前查 `tid` |

## 发现与榜单（7）

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_hot_videos` | 当前热门视频 | 分页，每页最多 50 |
| `bili_hot_buzzwords` | 热搜词 | 分页，可用于选题 |
| `bili_weekly_hot` | 每周必看 | `week=0` 返回期数列表 |
| `bili_rank` | 分区排行榜 | 全站与 24 个分区/分类，三日榜与七日榜 |
| `bili_user_info` | UP 主数据 | 粉丝数、等级、投稿数、总播放等 |
| `bili_user_videos` | UP 主投稿列表 | 分页、排序与关键词过滤 |
| `bili_followings` | 我关注的 UP 主 | 分页；支持「最常访问」与最近关注排序、昵称过滤 |

## 互动与消息（8）

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_reply` | 发表评论或回复评论 | 支持楼中楼：`rpid` 指定楼层，`root` 指定根评论；已回目标硬拦截 |
| `bili_like` | 点赞或取消点赞 | `like=false` 取消 |
| `bili_favorite_lists` | 收藏夹列表 | `uid=0` 表示自己的收藏夹 |
| `bili_favorite_content` | 收藏夹内容 | 分页与夹内关键词搜索 |
| `bili_send_message` | 发送私信 | 指定接收者 `receiver_uid` |
| `bili_unread_messages` | 未读消息数 | 私信、@、回复、点赞分类计数 |
| `bili_received_replies` | 收到的回复 | 最近的评论回复通知；入口会顺带执行发后复核 |
| `bili_received_at_and_likes` | @ 与点赞通知 | 最近的 @ 提及与点赞记录 |

## 值班与人设（6）

这 6 个工具直接读写插件家目录，只在配置了家目录的场景下有意义。家目录由 `BILI_FENSHEN_HOME` 覆盖，默认 `~/.dsh/bili-fenshen`。

| 工具 | 作用 | 要点 |
|---|---|---|
| `bili_feed` | 一次拉齐内容源 | 最常访问的前 N 个关注 UP 最新投稿，已按账本标 `seen`；`limit_up` ≤ 20，`per_up` ≤ 5 |
| `bili_ledger_append` | 批量追加账本事件 | 宿主补 `t` / `round`，校验必填字段，按 round/type/bvid/text 去重；单次 ≤ 40 条 |
| `bili_report_append` | 追加本轮日报 | 写入 `out/<日期>.md`，校验标题中的 round id，重复提交会被拒 |
| `bili_persona_lore` | 读取见闻正文 | 按中文子串匹配与今日冷却，只回最相关的 1 至 2 条，≤ 600 字 |
| `bili_persona_note` | 沉淀人设候选 | `kind=corpus` 或 `lore`；社区梗必须带 `originalText`（原帖热评原文） |
| `bili_verify_recent_comments` | 手动发后复核 | 登录态核对 `verify-pending.jsonl` 中的评论是否公开可见，10 分钟审核宽限窗 |

> 值班轮不需要手动调用 `bili_verify_recent_comments`：每轮第 0 步调用 `bili_received_replies` 时，入口会自动核对过了宽限窗的条目，并把结果写进账本。该工具保留给账号主人排查问题。

## 互动视频

在 `bili_upload_video_multi` 中按顺序提供视频路径与各分 P 的唯一标题。设置 `preview: true` 可先在本机检查素材画幅、时长与分支。通过 `requirements.txt` 安装的 pymediainfo 读取视频信息，无需 ffprobe。

```json
{
  "choices": [
    {"from_page": 1, "text": "查看原信", "to_page": 2},
    {"from_page": 1, "text": "相信证词", "to_page": 3},
    {"from_page": 2, "text": "继续", "to_page": 3}
  ],
  "preview": true
}
```

有 2 至 4 个出口时显示按钮，单一出口自动跳转。实际投稿需要账号具备互动投稿权限。关闭预检后，工具先建稿，再用创作中心返回的分 P CID 提交剧情树。`story_pending` 时可用原参数与返回的 BV 号作为 `resume_bvid` 续提；`check_archive` 表示建稿回执不确定，需要先到创作中心核对；`story_submitted` 表示接口已确认收到剧情树，审核与播放状态以B站为准。

预检完成或剧情树提交成功时返回 `success: true`。待续提、待核对或上传失败时返回 `success: false`，具体原因见 `status`。替换同一路径的素材或修改投稿信息后，会按新的投稿处理。升级前的本地记录缺少素材指纹，首次重试时需要先核对创作中心的记录。

## 相关文档

- 安装与客户端配置：[INSTALL.md](INSTALL.md)
- 插件值班白名单与配置：[../dsh-plugin/README.md](../dsh-plugin/README.md)
- 领域术语：[../CONTEXT.md](../CONTEXT.md)
