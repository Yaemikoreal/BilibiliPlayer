/**
 * lib/verify.js：发后复核的宿主侧口径（2026-12-03 方案 D）+ 熔断。
 *
 * 链路语义：Python 旁路复核把每条核过的评论写成账本 `verify` 事件；这里只做纯派生：
 *   - 7 天汇总（checked / visible / invisible / probeError）
 *   - 熔断：本地今天 ≥2 条不可见 ⇒ tripped；主人点过「恢复」（ackAt）之后的记录重新计数
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { shadowbanFrom, SHADOWBAN_TRIP_COUNT } from '../lib/verify.js'

const NOW = new Date('2026-12-03T12:00:00+08:00')
const ev = (t, rpid, verdict, extra = {}) => ({ type: 'verify', t, bvid: 'BV1xx411c7mD', rpid, verdict, ...extra })
const iso = (h, m = 0) => new Date(`2026-12-03T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`).toISOString()

test('空账本 / 没有 verify 事件 ⇒ 全 0、不熔断', () => {
  const s = shadowbanFrom([], { now: NOW })
  assert.deepEqual([s.checked, s.visible, s.invisible, s.probeError, s.todayInvisible, s.tripped], [0, 0, 0, 0, 0, false])
  assert.equal(s.lastAt, '')
  assert.deepEqual(shadowbanFrom([{ type: 'comment', t: iso(1), rpid: 9 }], { now: NOW }).checked, 0)
})

test('7 天汇总：found / missing / probe-error 分开数，invisible 取最近 5 条倒序', () => {
  const evs = [
    ev(iso(1), 1, 'found'),
    ev(iso(2), 2, 'missing', { detail: 'cursor 翻 4 页未命中' }),
    ev(iso(3), 3, 'probe-error'),
    ev(new Date('2026-11-20T10:00:00+08:00').toISOString(), 4, 'missing'), // 7 天外，不计
  ]
  const s = shadowbanFrom(evs, { now: NOW })
  assert.equal(s.checked, 3)
  assert.equal(s.visible, 1)
  assert.equal(s.invisible, 1)
  assert.equal(s.probeError, 1)
  assert.equal(s.lastAt, iso(3))
  assert.equal(s.items[0].rpid, 2)
  assert.match(s.items[0].detail, /cursor/)
})

test('同一条评论核多次（旁路 + 手动工具）⇒ 取最新一次', () => {
  const evs = [ev(iso(1), 7, 'missing'), ev(iso(2), 7, 'found')]
  const s = shadowbanFrom(evs, { now: NOW })
  assert.equal(s.checked, 1)
  assert.equal(s.visible, 1)
  assert.equal(s.invisible, 0, '后来核到了可见，不算不可见')
  const s2 = shadowbanFrom([ev(iso(1), 7, 'found'), ev(iso(2), 7, 'missing')], { now: NOW })
  assert.equal(s2.invisible, 1)
})

test('熔断：今天 ≥2 条不可见才触发；昨天的、探测失败的、宽限窗内的都不算', () => {
  const one = [ev(iso(10), 1, 'missing')]
  assert.equal(shadowbanFrom(one, { now: NOW }).tripped, false, '1 条不熔断')
  const two = [...one, ev(iso(11), 2, 'missing')]
  assert.equal(shadowbanFrom(two, { now: NOW }).tripped, true)
  assert.equal(shadowbanFrom(two, { now: NOW }).todayInvisible, 2)
  const yesterday = [ev(new Date('2026-12-02T23:50:00+08:00').toISOString(), 1, 'missing'), ev(new Date('2026-12-02T23:55:00+08:00').toISOString(), 2, 'missing')]
  assert.equal(shadowbanFrom(yesterday, { now: NOW }).tripped, false, '昨天的不可见过了午夜不再熔断')
  const errs = [...one, ev(iso(11), 3, 'probe-error')]
  assert.equal(shadowbanFrom(errs, { now: NOW }).tripped, false, '探测失败不是不可见')
  assert.equal(SHADOWBAN_TRIP_COUNT, 2)
})

test('恢复值班：ackAt 之前的不可见记录不再触发；之后新增的重新计数', () => {
  const evs = [ev(iso(10), 1, 'missing'), ev(iso(11), 2, 'missing')]
  assert.equal(shadowbanFrom(evs, { now: NOW }).tripped, true)
  const acked = shadowbanFrom(evs, { now: NOW, ackAt: iso(11, 30) })
  assert.equal(acked.tripped, false, '两条都在确认之前')
  assert.equal(acked.ackAt, iso(11, 30))
  assert.equal(acked.invisible, 2, '历史计数照旧显示，只是不再熔断')
  const again = shadowbanFrom([...evs, ev(iso(11, 40), 3, 'missing'), ev(iso(11, 45), 4, 'missing')], { now: NOW, ackAt: iso(11, 30) })
  assert.equal(again.tripped, true, '确认之后又新增两条 ⇒ 重新熔断')
  const oneMore = shadowbanFrom([...evs, ev(iso(11, 40), 3, 'missing')], { now: NOW, ackAt: iso(11, 30) })
  assert.equal(oneMore.tripped, false, '确认之后只新增一条 ⇒ 不熔断')
})

test('tripCount 可配置，事件缺失 rpid 的不计', () => {
  const evs = [ev(iso(10), 1, 'missing'), { type: 'verify', t: iso(11), verdict: 'missing' }]
  assert.equal(shadowbanFrom(evs, { now: NOW }).tripped, false)
  assert.equal(shadowbanFrom(evs, { now: NOW, tripCount: 1 }).tripped, true)
})
