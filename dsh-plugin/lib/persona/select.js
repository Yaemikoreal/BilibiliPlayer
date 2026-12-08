/**
 * 选择层（批次 2）：纯函数，只回答「这一轮选什么、选多少」。
 *
 * 边界（设计 §3.2）：
 *   - 这里不产出注入文本，也不读盘；文本装配在 compile.js / render.js。
 *   - 冷却、形态配额、语料抽样、lore 新鲜度只有这一份实现，预览与生产共用。
 *   - 同一 (card, state, bank, roundId, now) 必得同一选择结果。
 */
import { resolveLoreIndex } from './lore.js'
import { usedToday } from './state.js'
import { pickExpression } from './expression.js'
import { pickGoodSamples, pickBadSample } from './sample.js'

/** 只保留已知降级动作（未知项忽略，避免脏输入把编译搞坏）。 */
export const KNOWN_DEGRADE = Object.freeze(['lore:shrink', 'lore:drop', 'samples:half', 'samples:drop', 'state:shrink', 'state:drop'])

export const normalizeDegrade = (list) => (Array.isArray(list) ? list.map((x) => String(x)).filter((x) => KNOWN_DEGRADE.includes(x)) : [])

/**
 * canon 的"今天用过了吗"判定。
 *
 * 冷却表里 canonUsed 存的是**日期**（`YYYY-MM-DD`，见 state.js recordUsage），与 lore 存时间戳不同。
 * 优先用 `state.date`（deriveState 派生，纯函数可复现）；拿不到就退回 usedToday 的当天口径。
 */
export const canonUsedOn = (state, key) => {
  const at = state?.canonUsed?.[key]
  if (typeof at !== 'string') return false
  const day = state?.date
  return day ? at.slice(0, 10) === day : usedToday(state?.canonUsed, key)
}

/**
 * 挑选本轮要注入的 canon（最多 6 条，且跳过今天已经讲过的）。
 *
 * 为什么必须有这一步：`state.js` 一直在写 `canonUsed`，但全仓没有读取方 ⇒
 * canon 的"同一天不重复讲同一个梗"是空转的（W0-1 T2）。
 * 为什么是 6 而不是 4：卡里 6 条 canon 各有触发场景（问 AI / 夸可爱 / 骂营销号 / 问运营 /
 * 求三连 / 问画师），截到 4 会把后两条永远丢掉（W1-6 diff B12）。
 */
export const pickCanon = (card = {}, state = {}) =>
  (card?.canon || [])
    .filter((c) => c && c.when && c.say)
    .filter((c) => !canonUsedOn(state, c.when))
    .slice(0, 6)

/** 欠账 → 目标形态（决定 P4 抽哪个桶 / 哪类卡内样本）。 */
export const targetFormOf = (state = {}) => {
  const debt = state?.recent?.debt || {}
  const owed = []
  if (debt.question) owed.push('question')
  if (debt.reaction) owed.push('reaction')
  if (debt.experience) owed.push('experience')
  if (debt.emoji) owed.push('meme')
  return owed[0] || (state?.recent?.forms5?.length ? '' : 'reaction')
}

/**
 * P2 见闻索引：先按新鲜度排（lore.js 负责），这里决定本轮摆几条、记哪些冷却。
 * @returns {{entries:Array, maxItems:number, usedIds:string[]}}
 */
export const selectLore = (card = {}, state = {}, now = new Date(), { degrade = [] } = {}) => {
  const actions = normalizeDegrade(degrade)
  const has = (a) => actions.includes(a)
  const entries = resolveLoreIndex(card, state, now)
  const maxItems = has('lore:shrink') ? 5 : 8
  // P0-3：先分新鲜度再切片（与 renderLoreIndex 同一口径）。
  // 旧实现先 slice(0,8) 再 filter，前 8 条里只要有用过的，后面的新条目就永远进不了 P2。
  const usedIds = has('lore:drop')
    ? []
    : entries.filter((e) => !e.usedToday).slice(0, maxItems).map((e) => e.id)
  return { entries, maxItems, usedIds }
}

/**
 * P4 语料选择：优先表达库（真实热评），空则退化到卡内 samples；反例只随选中结果一起给。
 * 文本渲染留给 compile.js（renderExpression / renderSamples），这里只给出条目。
 * @returns {{source:'bank'|'card'|'', picked:Array, bad:object|null, expressionIds:string[], notes:string[]}}
 */
export const selectSamples = (card = {}, state = {}, bank = null, {
  roundId = 'round', targetForm = '', degrade = [], now = new Date(),
} = {}) => {
  const actions = normalizeDegrade(degrade)
  const has = (a) => actions.includes(a)
  const notes = []
  if (has('samples:drop')) return { source: '', picked: [], bad: null, expressionIds: [], notes }
  // 批次 3（设计 §4.3）：P4 每轮只给 1–2 条；samples:half 退到 1 条。
  const count = has('samples:half') ? 1 : 2

  if (bank) {
    const picked = pickExpression(bank, {
      form: targetForm || 'reaction',
      seed: `${roundId}:${targetForm}`,
      count,
      usedToday: state?.expressionUsed || {},
      now,
    })
    if (picked.length) {
      return {
        source: 'bank', picked,
        expressionIds: picked.map((e) => e?.id).filter(Boolean),
        bad: pickBadSample(card, roundId),
        notes: [`P4 用表达库（${targetForm || 'reaction'}，${picked.length} 条）`],
      }
    }
  }

  const goods = pickGoodSamples(card, {
    form: targetForm,
    seed: `${roundId}:${targetForm}`,
    count,
    avoidTexts: (state?.recent?.comments || []).map((c) => c.text),
  })
  if (goods.length) notes.push(`P4 退化到卡内样本（${goods.length} 条）`)
  return { source: 'card', picked: goods, bad: pickBadSample(card, roundId), expressionIds: [], notes }
}

/**
 * 一轮的完整选择结果。
 * @returns {{targetForm:string, lore:object, canon:Array, samples:object,
 *            used:{loreIds:string[], canonKeys:string[], expressionIds:string[]}, notes:string[]}}
 */
export const selectPersona = (card = {}, {
  state = {}, bank = null, roundId = 'round', now = new Date(), degrade = [],
} = {}) => {
  const targetForm = targetFormOf(state)
  const lore = selectLore(card, state, now, { degrade })
  const canon = pickCanon(card, state)
  const samples = selectSamples(card, state, bank, { roundId, targetForm, degrade, now })
  return {
    targetForm,
    lore,
    canon,
    samples,
    used: {
      loreIds: lore.usedIds,
      canonKeys: canon.map((c) => c.when),
      expressionIds: samples.expressionIds,
    },
    notes: samples.notes,
  }
}
