/**
 * 概览中枢的「观众」语义 + 账号拉取的超时口径（2026-12-03）。
 *
 * 背景：宿主空闲期（控制台没开、没在值班）也在做后台动作 —— 每 2 秒 3 次 stat、每 5 分钟 2 个带 Cookie
 * 的 B站请求。这些动作现在都按 `hasSubscribers()` / `lastViewAt` 门控，所以这两个读数的语义必须有测试钉住：
 *   · SSE 不可用、客户端退化为轮询时没有订阅者，只能靠 `lastViewAt` 判断有没有人看；
 *   · `fetchAccount` 以前没有超时，接口挂起只能靠 undici 默认 300 秒兜底。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOverviewHub } from '../lib/realtime.js'
import { fetchAccount } from '../lib/account.js'

const makeHub = (opts = {}) => createOverviewHub({ compute: () => ({ ok: 1 }), ...opts })

test('hasSubscribers：订阅 / 退订 / close 三种状态', () => {
  const hub = makeHub()
  assert.equal(hub.hasSubscribers(), false, '刚建好没人看')
  const off = hub.subscribe(() => {})
  assert.equal(hub.hasSubscribers(), true, '有订阅者')
  const off2 = hub.subscribe(() => {})
  off()
  assert.equal(hub.hasSubscribers(), true, '还有一个订阅者')
  off2()
  assert.equal(hub.hasSubscribers(), false, '全部退订')
  hub.subscribe(() => {})
  hub.close()
  assert.equal(hub.hasSubscribers(), false, 'close 清空订阅者')
  assert.equal(hub.stats().subscribers, 0)
})

test('lastViewAt：view / bump 都算「有人读」，publish 不算', () => {
  let t = 1000
  const hub = makeHub({ now: () => t, schedule: () => 1, cancel: () => {} })
  assert.equal(hub.lastViewAt, 0, '从没人读过')
  hub.view('poll')
  assert.equal(hub.lastViewAt, 1000, '轮询读概览 = 有观众')
  t = 5000
  hub.publish('poll')
  assert.equal(hub.lastViewAt, 1000, '内部 publish 不算观众（否则空闲期永远「有人在看」）')
  t = 9000
  hub.bump('stream-open')
  assert.equal(hub.lastViewAt, 9000, 'SSE 建连的首帧也算')
})

test('fetchAccount：两个请求都带 AbortSignal（8 秒硬超时），被中止时降级为未登录', async () => {
  const seen = []
  const fetchImpl = async (url, opts) => {
    seen.push({ url: String(url), hasSignal: !!opts?.signal, aborted: opts?.signal?.aborted })
    const err = new Error('This operation was aborted')
    err.name = 'AbortError'
    throw err
  }
  const cred = { sessdata: 'x', bili_jct: 'y', buvid3: 'z', dedeuserid: '1' }
  const acc = await fetchAccount(cred, fetchImpl, { timeoutMs: 50 })
  assert.deepEqual(acc, { loggedIn: false }, '中止 / 失败 ⇒ 未登录，不抛')
  assert.equal(seen.length, 1, 'nav 失败后不再发第二个请求')
  assert.equal(seen[0].hasSignal, true, '必须带 signal')
  // 正常路径：两个请求都带 signal
  seen.length = 0
  const okImpl = async (url, opts) => {
    seen.push({ url: String(url), hasSignal: !!opts?.signal })
    return { json: async () => (String(url).includes('/nav') ? { code: 0, data: { isLogin: true, mid: 42, uname: 'u' } } : { data: { follower: 3, following: 4 } }) }
  }
  const acc2 = await fetchAccount(cred, okImpl, { timeoutMs: 50 })
  assert.equal(acc2.loggedIn, true)
  assert.equal(seen.length, 2)
  assert.ok(seen.every((s) => s.hasSignal), 'nav 与 relation/stat 都要带 signal')
})

test('fetchAccount：没有 sessdata 直接返回未登录，不出网', async () => {
  let calls = 0
  const acc = await fetchAccount(null, async () => { calls++; return { json: async () => ({}) } })
  assert.deepEqual(acc, { loggedIn: false })
  assert.equal(calls, 0)
})
