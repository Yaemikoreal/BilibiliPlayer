/**
 * 评估层（批次 2）：体检 / 质量报告 / 归因聚合的对外入口。
 *
 * 设计 §3.2：本模块只做纯函数聚合，不读盘、不联网；控制台（批次 4）与离线评测（批次 5）
 * 共用同一份口径。现有实现仍住在 checkup.js / tagstats.js / attribution.js，这里负责组合。
 */
import { buildCheckup } from './checkup.js'
import { buildTagStats } from './tagstats.js'
import { lastPersonaInject, personaInjectOf } from './attribution.js'

export { buildCheckup, buildTagStats, lastPersonaInject, personaInjectOf }

/**
 * 质量报告：最近窗口的体检 + 换卡对比 + 最近一次注入归因。
 * @param {object} [o]
 * @param {Array}  [o.events] 账本事件（调用方负责先切窗口，端点层已用 windowPool 切 14 天）
 * @param {object|null} [o.card] 生效卡（给禁用词/自纠用）
 * @param {Date}   [o.now]
 * @param {number} [o.windowDays=14]
 * @param {number} [o.limit=20]
 * @returns {{ok:boolean, windowDays:number, n:number, checkup:object|null, level:string,
 *            reasons:string[], tags:Array, lastInject:object|null, generatedAt:string}}
 */
export const buildQualityReport = ({ events = [], card = null, now = new Date(), windowDays = 14, limit = 20 } = {}) => {
  const checkup = buildCheckup({ events, card, now, windowDays, limit }) || null
  const tags = buildTagStats({ events, limitPerTag: 3 })?.tags || []
  const lastInject = lastPersonaInject(events)
  return {
    ok: true,
    windowDays: Number(checkup?.windowDays) || windowDays,
    n: Number(checkup?.n) || 0,
    checkup,
    level: checkup?.verdict?.level || 'ok',
    reasons: checkup?.verdict?.reasons || [],
    tags,
    lastInject,
    // 本轮实际摆上台面的素材（冷却闭环的可查形态）
    lastHits: Array.isArray(lastInject?.hits) ? lastInject.hits : [],
    generatedAt: now.toISOString(),
  }
}
