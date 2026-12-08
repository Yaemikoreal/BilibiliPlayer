// dsh-plugin/test/mcp-write-paths.test.js
// Python 侧「无人值守保命逻辑」的离线单测（补 P2 测试债）：
//   ① `_validate_ledger_event`：账本事件必填/格式/枚举校验（模型手写脏数据的第一道闸）；
//   ② `bili_ledger_append`：去重、上限、缺 round id 的拒绝（账本是控制台唯一事实来源）；
//   ③ `bili_reply`：同一目标评论只回一次（跨轮硬判重，命中即在出网之前返回）；
//   ④ `_verify_pending_*`：发后复核记录的 7 天 TTL、坏行淘汰与时间排序。
//
// 纪律（照 test/persona.lore-tool.test.js）：
//   1. 家目录隔离：BILI_FENSHEN_HOME 指向 mkdtemp，不碰真实 ~/.dsh/bili-fenshen；
//   2. 全程离线：只调纯函数与本地读写，没有任何 B站 请求；
//   3. 没有 Python + bilibili_api/mcp 依赖时整体 skip。
//
// ⚠️ 只起 **一个** Python 进程（4 段共用一个 import，约 10s）：全量跑时同时有多个用例在
//    spawn 子进程，再叠加几次重量级 import 会把 spawn 计时类用例挤到偶尔超时（见
//    2026-11-18 审计的「故障注入⑧」）。共用一次 import 既快，也不给全量套件加抖动。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

const PYTHON = (() => {
  const candidates = [
    process.env.BILI_PYTHON,
    join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'),
    join(REPO_ROOT, '.venv', 'bin', 'python'),
    'python',
    'python3',
  ].filter(Boolean)
  for (const bin of candidates) {
    if ((bin.includes('/') || bin.includes('\\')) && !existsSync(bin)) continue
    const probe = spawnSync(bin, ['-c', "import importlib.util as u, sys; sys.exit(0 if u.find_spec('bilibili_api') and u.find_spec('mcp') else 1)"], {
      cwd: REPO_ROOT, encoding: 'utf8', timeout: 30000,
    })
    if (probe.status === 0) return bin
  }
  return ''
})()

const ROOT = mkdtempSync(join(tmpdir(), 'bf-write-'))
// 凭证隔离：测试不得依赖仓库根目录的真实 bili_credential.json（私密文件、云端不存在）。
// 用临时 dummy 凭证让 get_cred() 通过，所有出网调用仍被打桩。
const CRED = join(ROOT, 'cred.json')
writeFileSync(CRED, JSON.stringify({ sessdata: 'test', bili_jct: 'test', buvid3: 'test', dedeuserid: '1' }))
after(() => { try { rmSync(ROOT, { recursive: true, force: true }) } catch { /* 清理失败不掩盖结果 */ } })

const SCRIPT = String.raw`
import sys, os, json
sys.path.insert(0, ${JSON.stringify(REPO_ROOT)})
import mcp_server as M
from pathlib import Path

root = Path(${JSON.stringify(ROOT)})
out = {}

def use_home(name):
    """切家目录；顺手把账本缓存签名清掉，避免跨段复用上一段的解析结果。"""
    d = root / name
    d.mkdir(parents=True, exist_ok=True)
    os.environ['BILI_FENSHEN_HOME'] = str(d)
    M._ledger_cache._sig = None
    M._ledger_cache._events = []
    return d

# ───────── ① 账本事件校验（纯函数） ─────────
V = M._validate_ledger_event
ROUND = '2026-12-02T08:00:00.000Z'
def why(ev):
    obj, err = V(ev, 0, ROUND)
    return {'obj': obj, 'err': err}

out['validate'] = {
    'unknown_type': why({'type': 'nope'}),
    'not_object': why('x'),
    'comment_no_text': why({'type': 'comment', 'bvid': 'BV1xx411c7mD'}),
    'skip_no_reason': why({'type': 'skip', 'bvid': 'BV1xx411c7mD'}),
    'bad_bvid': why({'type': 'view', 'bvid': 'BV123'}),
    'scan_bad_decision': why({'type': 'reply-scan', 'bvid': 'BV1xx411c7mD', 'decision': 'maybe'}),
    'scan_posted_no_target': why({'type': 'reply-scan', 'bvid': 'BV1xx411c7mD', 'decision': 'posted'}),
    'reply_out_parent_str': why({'type': 'reply-out', 'bvid': 'BV1xx411c7mD', 'parent': 'abc', 'text': 'x'}),
    'ok_view': why({'type': 'view', 'bvid': 'BV1xx411c7mD'}),
    'keep_t': why({'type': 'like', 'bvid': 'BV1xx411c7mD', 't': '2026-01-01T00:00:00.000Z', 'round': 'r1'}),
}

# ───────── ② bili_ledger_append ─────────
home = use_home('ledger')
import asyncio
(home / 'state.json').write_text(json.dumps({'lastRunStartedAt': '2026-12-02T08:00:00.000Z'}), encoding='utf-8')
ledger = home / 'ledger.jsonl'
ledger.write_text(json.dumps({'t': '2026-12-02T08:01:00.000Z', 'round': '2026-12-02T08:00:00.000Z',
  'type': 'comment', 'bvid': 'BV1xx411c7mD', 'text': '同一条'}, ensure_ascii=False) + '\n', encoding='utf-8')

async def ledger_cases():
    dup = json.loads(await M.bili_ledger_append([
        {'type': 'comment', 'bvid': 'BV1xx411c7mD', 'text': '同一条'},
        {'type': 'view', 'bvid': 'BV1xx411c7mD'},
    ], venue='生态区'))
    dup2 = json.loads(await M.bili_ledger_append([{'type': 'view', 'bvid': 'BV1xx411c7mD'}]))
    too_many = json.loads(await M.bili_ledger_append([{'type': 'note', 'text': str(i)} for i in range(41)]))
    empty = json.loads(await M.bili_ledger_append([]))
    all_bad = json.loads(await M.bili_ledger_append([{'type': 'comment', 'bvid': 'BV1xx411c7mD'}]))
    return dup, dup2, too_many, empty, all_bad

dup, dup2, too_many, empty, all_bad = asyncio.run(ledger_cases())
out['ledger'] = {'dup': dup, 'dup2': dup2, 'too_many': too_many, 'empty': empty, 'all_bad': all_bad,
                 'lines': len(ledger.read_text(encoding='utf-8').strip().split('\n'))}

# 缺 round id：state.json 空 + 不注入环境变量 ⇒ 必须拒绝，而不是写半条
(home / 'state.json').write_text('{}', encoding='utf-8')
out['ledger']['no_round'] = json.loads(asyncio.run(M.bili_ledger_append([{'type': 'note', 'text': 'x'}])))
# 剧场档：comment 事件缺省补 venue
(home / 'state.json').write_text(json.dumps({'lastRunStartedAt': '2026-12-02T09:00:00.000Z'}), encoding='utf-8')
asyncio.run(M.bili_ledger_append([{'type': 'comment', 'bvid': 'BV1xx411c7mE', 'text': '补档'}], venue='AI话题区'))
out['ledger']['venue'] = json.loads(ledger.read_text(encoding='utf-8').strip().split('\n')[-1]).get('venue')

# ───────── ③ bili_reply 判重 ─────────
home = use_home('reply')
bvid = 'BV1xx411c7mD'
(home / 'ledger.jsonl').write_text('\n'.join([
    json.dumps({'t': '2026-12-01T10:00:00.000Z', 'round': 'r0', 'type': 'reply-out',
                'bvid': bvid, 'parent': 318480352401, 'text': '回过的话', 'rpid': 318480352402}, ensure_ascii=False),
    json.dumps({'t': '2026-12-01T10:05:00.000Z', 'round': 'r0', 'type': 'reply-out',
                'bvid': bvid, 'parent': 99, 'text': 'x'}, ensure_ascii=False),
]) + '\n', encoding='utf-8')
out['reply'] = json.loads(asyncio.run(M.bili_reply(bvid, '再来一条', rpid=318480352401)))

# ───────── ④ verify-pending TTL ─────────
use_home('verify')
from datetime import datetime, timedelta, timezone
old = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
fresh = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
M._verify_pending_append({'t': old, 'bvid': 'BV1old', 'rpid': 1, 'aid': 1})
M._verify_pending_append({'t': fresh, 'bvid': 'BV1new', 'rpid': 2, 'aid': 2})
path = M._verify_pending_file()
path.write_text(path.read_text(encoding='utf-8') + '{坏行\n', encoding='utf-8')
rows = M._verify_pending_read()
out['verify'] = {'n': len(rows), 'bvids': [e.get('bvid') for e in rows],
                 'file_lines': len([x for x in path.read_text(encoding='utf-8').split('\n') if x.strip()])}

# ───────── ⑤ 旁路复核（方案 D，全程离线：探测与凭证都打桩） ─────────
home = use_home('sidepass')
(home / 'state.json').write_text(json.dumps({'lastRunStartedAt': '2026-12-03T08:00:00.000Z'}), encoding='utf-8')
now_ts = datetime.now(timezone.utc)
due_ts = (now_ts - timedelta(minutes=30)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
young_ts = (now_ts - timedelta(minutes=2)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
M._verify_pending_append({'t': due_ts, 'round': 'r-prev', 'bvid': 'BV1dueA', 'aid': 1, 'rpid': 11, 'aid_x': 0})
M._verify_pending_append({'t': due_ts, 'round': 'r-prev', 'bvid': 'BV1dueB', 'aid': 2, 'rpid': 12, 'root': 5})
M._verify_pending_append({'t': young_ts, 'round': 'r-prev', 'bvid': 'BV1young', 'aid': 3, 'rpid': 13})
probed = []
async def fake_probe(sess, headers, entry):
    probed.append(entry.get('rpid'))
    return {'verdict': 'found' if entry.get('rpid') == 11 else 'missing', 'detail': 'mock'}
M._probe_reply_visible = fake_probe
M._verify_cred_headers = lambda: {}
M._verify_side_last_ts = 0.0
out['sidepass'] = {'first': asyncio.run(M._verify_sidepass())}
led = [json.loads(x) for x in (home / 'ledger.jsonl').read_text(encoding='utf-8').strip().split('\n')]
out['sidepass']['ledger'] = led
out['sidepass']['pending_after'] = [e.get('rpid') for e in M._verify_pending_read()]
out['sidepass']['probed'] = list(probed)
out['sidepass']['again_gap'] = asyncio.run(M._verify_sidepass()) is None
M._verify_side_last_ts = 0.0
out['sidepass']['again_nodue'] = asyncio.run(M._verify_sidepass()) is None
out['sidepass']['probed_after'] = len(probed)  # 宽限窗内的不出网、间隔内不出网

# bili_received_replies 把复核结果带在返回里；模型不需要做任何事
M._verify_pending_append({'t': due_ts, 'round': 'r-prev', 'bvid': 'BV1dueC', 'aid': 4, 'rpid': 14})
async def fake_get_replies(**kw):
    return {'items': []}
M.session.get_replies = fake_get_replies
M._verify_side_last_ts = 0.0
recv = json.loads(asyncio.run(M.bili_received_replies()))
out['sidepass']['recv'] = {'ok': recv.get('success', 'no-error' if 'error' not in recv else recv['error']), 'error': recv.get('error'), 'verify': recv.get('verify'), 'has_items': 'items' in recv}

print('@@RESULT@@' + json.dumps(out, ensure_ascii=False))
`

let cached = null
const result = () => {
  if (cached) return cached
  if (!PYTHON) throw new Error('no python')
  const env = { ...process.env, BILI_FENSHEN_HOME: join(ROOT, 'boot'), BILI_CRED_FILE: CRED, PYTHONIOENCODING: 'utf-8' }
  delete env.BILI_MCP_TOOLS        // 全量注册：这些工具必须在白名单外也能直接调用
  delete env.BILI_FENSHEN_ROUND_ID // round id 只从 state.json 走，测「缺 round」分支
  const res = spawnSync(PYTHON, ['-'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 180000, env, input: SCRIPT })
  const out = String(res.stdout || '')
  const line = out.split('@@RESULT@@').pop().trim()
  if (res.status !== 0 || !line) {
    throw new Error(`python 退出码 ${res.status}\nstdout: ${out.slice(-1500)}\nstderr: ${String(res.stderr || '').slice(-1500)}`)
  }
  cached = JSON.parse(line)
  return cached
}

const skip = PYTHON ? false : '没有可用的 Python（含 bilibili_api + mcp），跳过'
before(() => { if (!skip) result() })

/* ───────── ① ───────── */
test('账本事件校验：type/必填/格式/枚举四种拒绝路径 + 合法条目补 t/round', { skip }, () => {
  const v = result().validate
  for (const key of ['unknown_type', 'not_object', 'comment_no_text', 'skip_no_reason', 'bad_bvid',
    'scan_bad_decision', 'scan_posted_no_target', 'reply_out_parent_str']) {
    assert.equal(v[key].obj, null, `${key} 应该被拒绝`)
    assert.ok(v[key].err, `${key} 应该给出原因`)
  }
  assert.match(v.unknown_type.err, /type 只允许/)
  assert.match(v.comment_no_text.err, /缺必填字段 text/)
  assert.match(v.bad_bvid.err, /bvid 格式不合法/)
  assert.match(v.scan_posted_no_target.err, /targetRpid/)
  assert.match(v.reply_out_parent_str.err, /parent/)

  assert.equal(v.ok_view.obj.round, '2026-12-02T08:00:00.000Z')
  assert.match(v.ok_view.obj.t, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  // 显式给了 t / round 就不覆盖（宿主不篡改模型给的时间）
  assert.equal(v.keep_t.obj.t, '2026-01-01T00:00:00.000Z')
  assert.equal(v.keep_t.obj.round, 'r1')
})

/* ───────── ② ───────── */
test('bili_ledger_append：写入成功、同 round/type/bvid/text 重复被拒、超上限与缺 round 直接报错', { skip }, () => {
  const L = result().ledger
  assert.equal(L.dup.written, 1, '重复的 comment 被拒、view 写入')
  assert.equal(L.dup.rejected.length, 1)
  assert.match(L.dup.rejected[0].reason, /重复条目/)
  assert.equal(L.dup2.written, 0, '本轮已写过的 view 再次提交应被去重')
  assert.equal(L.dup2.success, false)
  assert.match(L.too_many.error, /一次最多 40 条/)
  assert.match(L.empty.error, /非空数组/)
  assert.match(L.all_bad.error, /没有一条通过校验/)
  assert.equal(L.all_bad.written, 0)
  assert.equal(L.lines, 2, '账本只追加了通过校验的那条（预置 1 + 写入 1）')
  assert.match(L.no_round.error, /round id/)
  assert.equal(L.venue, 'AI话题区', 'comment/reply-out 事件应补上 venue')
})

/* ───────── ③ ───────── */
test('bili_reply：同一 (bvid, rpid) 已在账本里 ⇒ 直接拒绝且不出网', { skip }, () => {
  const r = result().reply
  assert.equal(r.alreadyReplied, true)
  assert.match(r.error, /已经回复过/)
  assert.equal(r.rpid, 318480352401)
})

/* ───────── ④ ───────── */
test('verify-pending：7 天 TTL 淘汰旧记录、坏行丢弃、读出按时间升序', { skip }, () => {
  const v = result().verify
  assert.equal(v.n, 1, '8 天前的记录应被 TTL 清掉')
  assert.deepEqual(v.bvids, ['BV1new'])
  assert.equal(v.file_lines, 2, '写入时顺手淘汰过期行（只留 fresh + 手工塞的坏行）')
})

/* ───────── ⑤ ───────── */
test('旁路复核：过宽限窗的才出网、结果写账本 verify 事件、核完的移出待核、宽限窗内的不动', { skip }, () => {
  const s = result().sidepass
  assert.equal(s.first.summary.found, 1)
  assert.equal(s.first.summary.missing, 1)
  assert.deepEqual(s.probed, [11, 12], '只探测过了宽限窗的两条（最旧优先）')
  const types = s.ledger.map((e) => `${e.type}:${e.rpid}:${e.verdict}:${e.visible}`)
  assert.deepEqual(types, ['verify:11:found:true', 'verify:12:missing:false'], '每条核过的都要落一条账本 verify 事件')
  assert.equal(s.ledger[0].round, '2026-12-03T08:00:00.000Z', 'round 取本轮 id')
  assert.equal(s.ledger[0].targetRound, 'r-prev', 'targetRound 记被核评论发出的那一轮')
  assert.deepEqual(s.pending_after, [13], '出结论的移出待核；宽限窗内的留着下轮核')
  assert.equal(s.again_gap, true, '间隔内再调不出网')
  assert.equal(s.again_nodue, true, '没有过宽限窗的条目 ⇒ None')
  assert.equal(s.probed_after, 2, '上面两次都不该探测')
  assert.equal(s.recv.ok, 'no-error', 'bili_received_replies 本体照常返回')
  assert.equal(s.recv.error, null, '没有错误字段')
  assert.equal(s.recv.has_items, true)
  assert.equal(s.recv.verify.summary.missing, 1, '返回里带 verify 块（rpid 14 被核为不可见）')
  assert.deepEqual(s.recv.verify.items.map((x) => x.rpid), [14])
})
