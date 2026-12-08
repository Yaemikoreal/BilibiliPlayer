/**
 * 人设运行时门面（批次 2）：load → select → render 的唯一生产/预览路径，以及 JS→Python 导出。
 *
 * 设计 §3.1–3.4：
 *   - 生产（runPersona）与控制台预览（previewPersona）共用 loadPersona + buildLayers；
 *   - 导出文件 `persona-runtime.json` 是 Python 侧唯一的人设真源（Python 不再解析 card.json）；
 *   - 旧入口 `index.js` 的 resolvePersona/previewPersona 保留为同名薄转发。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_PRESET, PRESETS_DIR, assetDir, homeDir, loadBank, loadCard, personaDir, readActive } from './store.js'
import { loadPersona, buildRoundInputs } from './load.js'
import { buildLayers } from './render.js'
import { renderPersonaText } from './compile.js'
import { validateCard, l0Checks, injectedText } from './card.js'
import { loadLegacy, legacyBlock } from './legacy.js'
import { resolveModes } from './budget.js'
import { normalizeBank, BUCKETS } from './expression.js'
import { LINT_SPEC } from './lint.js'
import { describeCheckup } from './selfcorrect.js'

/** 插件根（`<插件>/prompts/persona` 往上两级）：相对路径与 `preset:` 的解析基准。 */
const PLUGIN_ROOT = join(PRESETS_DIR, '..', '..')

/** `preset:whale` → `whale`；其它形态返回空串（W3-5 可移植表示法）。 */
const PRESET_REF = /^preset\s*:\s*([\w-]+)$/i
export const presetRefOf = (raw) => {
  const m = PRESET_REF.exec(String(raw ?? '').trim())
  return m ? m[1] : ''
}

/** 相对路径的解析根（按顺序尝试）：插件根 → 家目录 → 家目录/persona。 */
export const legacyRoots = () => [PLUGIN_ROOT, homeDir(), join(homeDir(), 'persona')]

/** legacy 直通已弃用（设计 §10）：保留一个版本，控制台/健康检查明确标出来。 */
export const LEGACY_DEPRECATED_NOTE = 'legacy 直通已弃用：下一版本移除；建议在控制台切换到人设卡'

const checkupSummary = (round) => ({
  level: round.checkup?.verdict?.level || 'ok',
  n: round.checkup?.n || 0,
  reasons: round.checkup?.verdict?.reasons || [],
  selfCorrect: round.selfCorrect,
  summary: round.checkup ? describeCheckup(round.checkup) : '',
})

/**
 * 解析本轮人设（生产路径）。
 * @param {object} opts
 * @param {object} [opts.cfg] 插件配置（只看 personaPrompt）
 * @param {Array}  [opts.events] 账本事件（派生今日状态）
 * @param {string} [opts.roundId]
 * @param {Date}   [opts.now]
 * @param {number} [opts.modeMax] 旧口径单一字数上限（评论 100 / 楼中楼 40）
 * @param {object|'card'|null} [opts.modes] 场域字数：'card' = 读生效卡 voice.modes；
 *        对象 = 直接指定；null = 退回旧口径 modeMax（默认，保持升级前字节）
 * @param {string[]} [opts.degrade] 降级动作（W1-5）
 * @returns {{mode:'legacy'|'card'|'missing', before:string, after:string, card:object|null,
 *            source:string, path:string, stats:object|null, notes:string[], state:object|null,
 *            personaTag:string, degraded?:string[], deprecated?:boolean}}
 */
export const runPersona = ({ cfg = {}, events = [], roundId = 'round', now = new Date(), modeMax = 100, modes = null, degrade = [], active = null } = {}) => {
  const rawPrompt = String(cfg?.personaPrompt ?? '').trim()
  // W3-5：`personaPrompt` 支持 `preset:whale` / 相对路径 / 绝对路径或内联正文，旧行为兼容。
  const presetReq = presetRefOf(rawPrompt)
  const warnings = []

  // 1) legacy 直通（内联正文 / 绝对路径 / 相对路径）；已弃用，但保留一个版本。
  if (rawPrompt && !presetReq) {
    const leg = loadLegacy(rawPrompt, { roots: legacyRoots() })
    if (leg.text) {
      return {
        mode: 'legacy', before: leg.block, after: '', card: null, source: leg.source,
        path: '', stats: null, notes: [leg.note, LEGACY_DEPRECATED_NOTE].filter(Boolean),
        state: null, personaTag: 'legacy', deprecated: true,
      }
    }
    // ⭐ 解析失败不再"静默注入一段没人设的警告然后继续跑"：记警告并**回落卡链路**。
    warnings.push(`personaPrompt 解析失败（${leg.note || '读不到'}）→ 本轮回落卡链路`)
  }

  // 2) v2 卡（`preset:<id>` 时用配置指定的预设，否则读 active.json）
  const act = active || (presetReq ? { mode: 'preset', presetId: presetReq } : readActive())
  const input = loadPersona({ cfg, events, now, active: act })
  if (!input.card) {
    const note = `${input.loaded.error || '人设卡读不到'}（本轮按中性说话）`
    return {
      mode: 'missing', before: legacyBlock('', note), after: '', card: null, source: 'missing',
      path: input.loaded.path, stats: null, notes: [...warnings, note], state: null, personaTag: 'missing',
    }
  }

  const card = input.card
  // 场域字数：生产链路读卡（W1-2）；显式传对象则直接生效；null 保持旧口径
  const effModes = modes === 'card' ? input.modes : modes
  const layer = buildLayers({
    card, state: input.state, bank: input.bank, now, modes: effModes, degrade, roundId,
    loreDir: input.loreDir, memoryText: input.memoryText, selfCorrect: input.selfCorrect,
  })

  return {
    mode: 'card', before: layer.c1, after: layer.c2, card, source: input.loaded.source, path: input.loaded.path,
    stats: layer.stats, notes: [...warnings, ...(layer.notes || [])], state: input.state, personaTag: layer.tag,
    blocks: layer.blocks, targetForm: layer.targetForm,
    // ⭐ 这一轮"摆到台面上"的见闻/canon/语料 ⇒ 宿主在轮末 recordUsage 回写冷却表。
    used: layer.used || { loreIds: [], canonKeys: [], expressionIds: [] },
    // W1-0 / W1-5：本轮实际执行的降级动作（W2-1 写 persona-inject.degraded）
    degraded: layer.degraded, modes: effModes || null,
    memory: input.memory,
    checkup: checkupSummary(input),
  }
}

/** 旧入口兼容名：`resolvePersona` 保留一个版本。 */
export const resolvePersona = runPersona

/**
 * 控制台预览：给定卡（缺省=生效卡）编译一次，返回文本与预算统计。不落盘、不注入、不发布。
 *
 * P0-7：预览与生产必须共用**同一份取数**（loadPersona）与**同一个渲染函数**（buildLayers）。
 * `text` 仍保留旧的可读块标题（兼容控制台），`before` / `after` 是与生产逐字节一致的注入段。
 */
export const previewPersona = ({ card = null, cfg = {}, events = [], roundId = 'preview', now = new Date(), modeMax = 100, modes = 'card', degrade = [], active = null } = {}) => {
  const act = active || readActive()
  const input = loadPersona({ cfg, events, now, active: act })
  const picked = card || input.card
  if (!picked) return { ok: false, error: '没有可预览的人设卡', text: '', stats: null }
  // 显式传入的卡可能不是 active 卡：状态/记忆/体检/资产仍按同一份取数重算（P0-7 同源）。
  const round = picked === input.card ? input : { ...input, ...buildRoundInputs({ cfg, events, now, card: picked, act }) }
  const effModes = modes === 'card' ? resolveModes(picked) : modes
  const layer = buildLayers({
    card: picked, state: round.state, bank: round.bank, now, modes: effModes, degrade, roundId,
    loreDir: round.loreDir, memoryText: round.memoryText, selfCorrect: round.selfCorrect,
  })
  const compiled = { text: renderPersonaText(layer.blocks), stats: layer.stats, notes: layer.notes }
  const l0 = l0Checks(picked, { text: injectedText(picked) })
  const v = validateCard(picked)
  return {
    ok: true,
    text: compiled.text,
    // 与 runPersona 返回的 before/after 同源：控制台「真正注入」展示这两段。
    before: layer.c1,
    after: layer.c2,
    stats: compiled.stats,
    notes: compiled.notes,
    state: round.state,
    l0,
    errors: v.errors,
    warnings: v.warnings,
    tag: `${picked.id}@${picked.version}`,
    modes: effModes || null,
    budget: layer.budget,
    degraded: layer.degraded,
    memory: round.memory,
    checkup: checkupSummary(round),
  }
}

/* ───────────────────────── JS → Python 导出（设计 §6） ───────────────────────── */

export const RUNTIME_SPEC = 'bili-fenshen.persona-runtime/v1'

/** 导出文件路径：`<家目录>/persona/persona-runtime.json`（派生物，原子写，不入 git）。 */
export const runtimeExportFile = () => join(personaDir(), 'persona-runtime.json')

const mtimeOf = (file) => {
  try { return statSync(file).mtimeMs } catch { return null }
}

/** 生效语料库文件（用户库优先，preset 回落内置种子）；找不到返回空串。 */
const bankFileOf = (act) => {
  for (const name of ['expression-bank.json', 'expression-bank.seed.json']) {
    const file = join(assetDir(act), name)
    if (existsSync(file)) return file
  }
  return ''
}

const cardForExport = (card = {}) => ({
  id: String(card.id || ''),
  version: String(card.version || ''),
  name: String(card.name || ''),
  voice: {
    modes: card.voice?.modes && typeof card.voice.modes === 'object' ? card.voice.modes : {},
    avoid: card.voice?.avoid && typeof card.voice.avoid === 'object' ? card.voice.avoid : {},
  },
  redlines: (Array.isArray(card.redlines) ? card.redlines : [])
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({ id: r.id || '', rule: r.rule || '', lexicon: r.lexicon || '', severity: r.severity || '' })),
  canon: (Array.isArray(card.canon) ? card.canon : [])
    .filter((c) => c && c.when && c.say)
    .map((c) => ({ when: String(c.when), say: String(c.say) })),
  loreIndex: (Array.isArray(card.loreIndex) ? card.loreIndex : [])
    .filter((e) => e && e.id)
    .map((e) => ({
      id: String(e.id),
      keys: (Array.isArray(e.keys) ? e.keys : []).map((k) => String(k)),
      oneLine: String(e.oneLine || ''),
      disabled: e.disabled === true,
    })),
})

const bankForExport = (bank) => {
  const norm = normalizeBank(bank || {})
  const entries = []
  for (const form of BUCKETS) {
    for (const e of norm.buckets[form] || []) {
      entries.push({
        id: e.id, form, text: e.text, situation: e.situation, style: e.style,
        heat: e.heat, status: e.status, origin: e.origin, disabled: e.disabled === true,
      })
    }
  }
  return { spec: norm.spec, updatedAt: norm.updatedAt, entries }
}

/**
 * 导出当前生效卡/语料库给 Python 侧（原子写）。
 * 触发点：保存卡、保存语料库、切换预设、版本回滚、启动发现过期、控制台「重新导出」。
 * @returns {{ok:boolean, path:string, spec:string, generatedAt:string, source:object|null,
 *            files:object|null, stale:boolean, error?:string}}
 */
export const exportRuntime = ({ active = null } = {}) => {
  const file = runtimeExportFile()
  const base = { ok: false, path: file, spec: RUNTIME_SPEC, generatedAt: '', source: null, files: null, stale: false }
  try {
    const act = active || readActive()
    const loaded = loadCard(act)
    if (!loaded.card) return { ...base, error: loaded.error || '人设卡读不到' }
    const card = loaded.card
    const bank = loadBank(act)
    const bankFile = bankFileOf(act)
    const generatedAt = new Date().toISOString()
    const source = {
      mode: act.mode === 'file' ? 'file' : 'preset',
      presetId: act.mode === 'file' ? '' : String(act.presetId || DEFAULT_PRESET),
      cardId: String(card.id || ''),
      cardVersion: String(card.version || ''),
      tag: `${card.id}@${card.version}`,
      assetsDir: assetDir(act),
      cardPath: loaded.path,
      bankPath: bankFile,
    }
    const files = {
      card: { path: loaded.path, mtimeMs: mtimeOf(loaded.path) },
      bank: bankFile ? { path: bankFile, mtimeMs: mtimeOf(bankFile) } : null,
    }
    const doc = {
      spec: RUNTIME_SPEC,
      generatedAt,
      source,
      files,
      card: cardForExport(card),
      bank: bankForExport(bank),
      lint: { ref: 'lint-rules.json', spec: LINT_SPEC },
    }
    mkdirSync(personaDir(), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
      renameSync(tmp, file) // 原子替换：Python 不会读到半截 JSON
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* tmp 没写出来 / 删不掉都不影响结果 */ }
      throw e
    }
    return { ...base, ok: true, generatedAt, source, files, path: file }
  } catch (e) {
    return { ...base, error: String(e?.message ?? e) }
  }
}

/**
 * 读导出文件并判定是否过期（供控制台/启动自愈）。
 * 过期口径（§6.2）：导出时记录的 card/bank 文件 mtime 之后文件又被改过，或文件已缺失。
 * @returns {{ok:boolean, present:boolean, path:string, spec:string, generatedAt:string,
 *            source:object|null, stale:boolean, reasons:string[], error?:string}}
 */
export const runtimeExportStatus = () => {
  const file = runtimeExportFile()
  const base = { ok: false, present: false, path: file, spec: '', generatedAt: '', source: null, stale: false, reasons: [] }
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    return { ...base, present: existsSync(file), error: existsSync(file) ? `导出文件读不到或不是合法 JSON：${e?.message ?? e}` : '导出文件缺失' }
  }
  if (!raw || raw.spec !== RUNTIME_SPEC) return { ...base, present: true, error: `导出文件 spec 不匹配：${raw?.spec || '（空）'}` }
  const reasons = []
  for (const role of ['card', 'bank']) {
    const entry = raw.files?.[role]
    if (!entry?.path) continue
    const now = mtimeOf(entry.path)
    if (now === null) reasons.push(`${role} 文件已缺失：${entry.path}`)
    else if (Number.isFinite(Number(entry.mtimeMs)) && now > Number(entry.mtimeMs) + 1) reasons.push(`${role} 文件已更新：${entry.path}`)
  }
  return {
    ok: true, present: true, path: file, spec: raw.spec, generatedAt: String(raw.generatedAt || ''),
    source: raw.source || null, stale: reasons.length > 0, reasons,
  }
}

/**
 * 启动/控制台自愈：导出缺失、损坏或过期就重导一次；绝不抛。
 * @returns {{exported:boolean, status:object, error?:string}}
 */
export const ensureRuntimeExport = () => {
  try {
    const status = runtimeExportStatus()
    if (status.ok && !status.stale) return { exported: false, status }
    const out = exportRuntime()
    return { exported: out.ok === true, status: runtimeExportStatus(), error: out.error }
  } catch (e) {
    return { exported: false, status: runtimeExportStatus(), error: String(e?.message ?? e) }
  }
}
