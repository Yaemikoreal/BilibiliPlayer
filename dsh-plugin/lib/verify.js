/**
 * 发后复核的宿主侧口径（纯函数，2026-12-03 方案 D）。
 *
 * 链路：`bili_reply` 发出 → 写 verify-pending.jsonl → 下一轮 `bili_received_replies` 入口旁路核对
 * → Python 把结果写成账本 `verify` 事件（宿主/控制台只读账本，不自己出网）。
 *
 * 账本事件形状（Python 侧 `_verify_run` 写）：
 *   { type:'verify', t, round, bvid, rpid, verdict:'found'|'missing'|'probe-error',
 *     visible:true|false|null, detail, targetRound }
 *
 * 熔断（owner 2026-12-03 拍板）：**本地今天**有 ≥2 条被核为不可见 ⇒ 自动值班暂停触发，直到账号主人
 * 在控制台点「恢复值班」（写 state.shadowbanAckAt）。只拦自动值班，不拦手动「跑一轮」，也不改 config.json。
 */
import { dayKeyOf } from './activity.js'

export const SHADOWBAN_TRIP_COUNT = 2

const toMs = (iso) => {
  const ms = Date.parse(String(iso ?? ''))
  return Number.isFinite(ms) ? ms : 0
}

/**
 * 从账本事件里汇总发后复核结果。
 * @param {Array} events 账本事件（任意顺序；建议传 7 天窗口子集）
 * @param {object} [o]
 * @param {Date|number} [o.now]
 * @param {string|number} [o.ackAt] 上次「恢复值班」时刻（state.shadowbanAckAt）；它之前的不可见记录不再触发熔断
 * @param {number} [o.tripCount] 触发熔断的条数阈值
 */
export function shadowbanFrom(events, o = {}) {
  const list = Array.isArray(events) ? events : []
  const nowMs = o.now instanceof Date ? o.now.getTime() : (Number(o.now) || Date.now())
  const now = new Date(nowMs)
  const today = dayKeyOf(now.toISOString())
  const ackMs = toMs(o.ackAt)
  const tripCount = Math.max(1, Number(o.tripCount) || SHADOWBAN_TRIP_COUNT)

  // 同一条评论可能被核过多次（旁路 + 手动工具）：按 (bvid,rpid) 取最新一次
  const latest = new Map()
  for (const e of list) {
    if (!e || e.type !== 'verify' || !e.rpid) continue
    const ms = toMs(e.t)
    if (ms && ms < nowMs - 7 * 86400_000) continue
    const key = `${e.bvid || ''}#${e.rpid}`
    const prev = latest.get(key)
    if (!prev || toMs(prev.t) <= ms) latest.set(key, { ...e, _ms: ms })
  }
  const rows = [...latest.values()].sort((a, b) => a._ms - b._ms)
  const invisible = rows.filter((e) => e.verdict === 'missing' || e.visible === false)
  const todayInvisible = invisible.filter((e) => dayKeyOf(e.t) === today)
  // 熔断只看「上次确认之后」的记录：主人点过恢复，旧的不可见不再反复触发
  const freshInvisible = ackMs ? todayInvisible.filter((e) => e._ms > ackMs) : todayInvisible
  const last = rows.length ? rows[rows.length - 1] : null
  return {
    checked: rows.length,
    visible: rows.filter((e) => e.verdict === 'found').length,
    invisible: invisible.length,
    probeError: rows.filter((e) => e.verdict === 'probe-error').length,
    todayInvisible: todayInvisible.length,
    lastAt: last ? String(last.t || '') : '',
    tripped: freshInvisible.length >= tripCount,
    ackAt: ackMs ? new Date(ackMs).toISOString() : '',
    items: invisible.slice(-5).reverse().map((e) => ({
      bvid: e.bvid || '', rpid: e.rpid, t: e.t || '', detail: e.detail || '',
    })),
  }
}
