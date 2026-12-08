/**
 * 取数层（批次 2）：active → 卡 → 资产 → 账本派生状态 → 记忆/体检输入。
 *
 * 边界（设计 §3.2）：**只有这里读盘**；select/render 都是纯函数。
 * 生产（runtime.runPersona）与控制台预览（runtime.previewPersona）必须共用本入口，
 * 这样"预览看到的输入"与"线上真正注入的输入"是同一份（P0-7）。
 */
import { join } from 'node:path'
import { loadCard, loadBank, readActive, assetDir } from './store.js'
import { deriveState, loadState } from './state.js'
import { buildMemory, filterMemoryRelevant, renderMemory, MEMORY_C2_ENTRIES, MEMORY_C2_CHARS } from '../memory.js'
import { buildCheckup } from './checkup.js'
import { selfCorrectFromCheckup } from './selfcorrect.js'
import { resolveBudget, resolveModes } from './budget.js'

/**
 * 一轮人设的**共同输入**（生产与预览必须一致，P0-7）。
 *
 * 旧 previewPersona 只传了 state + bank，漏了 memory / selfCorrect / 绝对 loreDir /
 * 14 天体检窗口；控制台却标注「真正注入」——预览与线上看到的是两份东西。
 */
export const buildRoundInputs = ({ cfg = {}, events = [], now = new Date(), card, act }) => {
  const persisted = loadState()
  const state = deriveState({ events, card, now, persisted })
  const bank = loadBank(act)
  // 见闻索引里的"去读"路径必须是真实绝对路径（preset 模式指向插件包内）
  const loreDir = join(assetDir(act), 'lore')
  const keywords = Array.isArray(cfg?.keywords) ? cfg.keywords : []
  const mem = buildMemory({ events, now, max: MEMORY_C2_ENTRIES })
  const relevant = filterMemoryRelevant(mem.entries, { keywords })
  const memoryPicked = relevant.length
    ? relevant
    : (keywords.length ? mem.entries.slice(0, 1) : mem.entries)
  const memoryText = renderMemory(memoryPicked, { max: MEMORY_C2_ENTRIES, maxChars: MEMORY_C2_CHARS })
  // W7-3：用账本里已有的发声事件体检（含本轮的会自己夸自己），超阈值就在这轮补一句动作。
  // 生产与预览共用同一个窗口（14 天 / 近 20 条），别再各写一套。
  const checkup = buildCheckup({ events, now, windowDays: 14, limit: 20, card })
  const selfCorrect = selfCorrectFromCheckup(checkup)
  return {
    state,
    bank,
    loreDir,
    memoryText,
    selfCorrect,
    memory: {
      injected: memoryPicked.map((e) => ({ id: e.id, title: e.title, importance: e.importance, decayed: e.decayed })),
      pool: mem.pool,
      relevant: relevant.length,
      fallbackToRecent: !relevant.length && mem.entries.length > 0 && keywords.length > 0,
    },
    checkup,
  }
}

/**
 * 读盘并组装 PersonaInput（供 runtime 的 run/preview 共用）。
 * @returns {{active:object, loaded:object, card:object|null, bank:object|null, loreIndex:Array,
 *            state:object|null, loreDir:string, memoryText:string, selfCorrect:string,
 *            memory:object|null, checkup:object|null, modes:object, budget:object, notes:string[]}}
 */
export const loadPersona = ({ cfg = {}, events = [], now = new Date(), active = null } = {}) => {
  const act = active || readActive()
  const loaded = loadCard(act)
  if (!loaded.card) {
    return {
      active: act, loaded, card: null, bank: null, loreIndex: [], state: null, loreDir: join(assetDir(act), 'lore'),
      memoryText: '', selfCorrect: '', memory: null, checkup: null, modes: {}, budget: {}, notes: [],
    }
  }
  const card = loaded.card
  const round = buildRoundInputs({ cfg, events, now, card, act })
  return {
    active: act,
    loaded,
    card,
    bank: round.bank,
    loreIndex: Array.isArray(card.loreIndex) ? card.loreIndex : [],
    state: round.state,
    loreDir: round.loreDir,
    memoryText: round.memoryText,
    selfCorrect: round.selfCorrect,
    memory: round.memory,
    checkup: round.checkup,
    modes: resolveModes(card),
    budget: resolveBudget(card),
    notes: [],
  }
}
