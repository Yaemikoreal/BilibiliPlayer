/**
 * 人设模块门面：一个函数决定"这一轮喂什么人设"，以及"喂在哪"。
 *
 * 解析顺序（**兼容优先**）：
 *   1. `cfg.personaPrompt` 非空 → **legacy 直通**（行为与升级前完全一致，含文件路径/内联正文）；
 *   2. 否则 → v2 卡：`<家目录>/persona/active.json`（默认 `{mode:'preset',presetId:'whale'}`）；
 *   3. 卡读不到 → 中性降级（并在 notes 里说明原因，绝不让路径字符串当人设）。
 *
 * 注入位置（**位置即设计**）：
 *   - `before`：P1 常驻核心 + P2 见闻索引 —— 放在章程之前；
 *   - `after` ：P3 今日状态 + P4 语料样本 + P5 最后一公里 —— 放在整轮 prompt 的最末尾。
 *   这样"事实"在前、"行为"贴生成点，符合酒馆 depth 注入的结论。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadCard, readActive, writeActive, readAssetJson, assetDir, homeDir, personaDir, PRESETS_DIR, listPresets, saveCard, seedIfEmpty, listVersions, readVersion, materializeUserCopy, saveBank, writeLoreBody, loadBank } from './store.js'
import { compilePersona, buildCore, renderPersonaText } from './compile.js'
import { buildLayers, resolvePosition } from './layers.js'
import { deriveState, loadState, saveState, recordUsage, debtLine, formOf, timeOfDayOf, hasEmoji } from './state.js'
import { loadLegacy } from './legacy.js'
import { validateCard, l0Checks, migrateLegacyMarkdown, injectedText, SPEC } from './card.js'
import { normalizeBank, bankStats, BUCKETS } from './expression.js'
import { resolveLoreIndex, lorePath, validateLoreEntry } from './lore.js'
import { charLen } from './text.js'
import { buildLintRules, LINT_SPEC, DEFAULT_ROLLOUT, normalizeRollout, ROLLOUT_MODES } from './lint.js'
import { guardPrompt, resolveBudget, resolveModes, normalizeModes, effectiveModes, degradationPlan, FALLBACK_MODES } from './budget.js'
import { processGrowth, appendPending, vetCorpus, vetLore, pruneBucket, GROWTH_LIMITS } from './growth.js'
import { buildMemory, filterMemoryRelevant, renderMemory, MEMORY_C2_ENTRIES, MEMORY_C2_CHARS } from '../memory.js'
import { buildCheckup } from './checkup.js'
import { buildTagStats } from './tagstats.js'
import { scoreSpeakDecision, describeSpeakDecision } from './speak.js'
import { selfCorrectFromCheckup, describeCheckup } from './selfcorrect.js'
import { runPersona, resolvePersona, previewPersona, presetRefOf, legacyRoots, exportRuntime, runtimeExportStatus, ensureRuntimeExport, RUNTIME_SPEC, runtimeExportFile, LEGACY_DEPRECATED_NOTE } from './runtime.js'
import { loadPersona } from './load.js'
import { selectPersona, selectLore, selectSamples, pickCanon, canonUsedOn } from './select.js'
import { buildQualityReport } from './eval.js'

export {
  SPEC, validateCard, l0Checks, migrateLegacyMarkdown, injectedText,
  listPresets, saveCard, listVersions, readVersion, seedIfEmpty, readActive, writeActive, loadCard,
  deriveState, loadState, saveState, recordUsage, compilePersona, buildCore, normalizeBank, bankStats,
  resolveLoreIndex, lorePath, guardPrompt, debtLine, formOf, timeOfDayOf, hasEmoji,
  materializeUserCopy, saveBank, writeLoreBody, loadBank,
  processGrowth, appendPending, vetCorpus, vetLore, pruneBucket, GROWTH_LIMITS,
  // W1-0 / W1-2 / W1-3 / W1-5 的纯函数与常量（控制台 / W2 归因直接复用，别再各写一份）
  buildLayers, resolvePosition, renderPersonaText,
  resolveBudget, resolveModes, normalizeModes, effectiveModes, degradationPlan, FALLBACK_MODES,
  // W7-1 记忆（纯函数 + 注入上限常量）
  buildMemory, filterMemoryRelevant, renderMemory, MEMORY_C2_ENTRIES, MEMORY_C2_CHARS,
  // W7-3 体检自纠（W5-2 的控制台表现用 buildCheckup；这里同时导出，避免两边各写一份）
  buildCheckup, selfCorrectFromCheckup, describeCheckup,
  // W5-2 换卡对比 / W7-2 发言门控的打分核心（接线在 index.js，纯函数在这里）
  buildTagStats, scoreSpeakDecision, describeSpeakDecision,
  // 批次 2：运行时门面（load → select → render）与 JS→Python 导出
  runPersona, resolvePersona, previewPersona, presetRefOf,
  exportRuntime, runtimeExportStatus, ensureRuntimeExport, RUNTIME_SPEC, runtimeExportFile, LEGACY_DEPRECATED_NOTE,
  loadPersona, selectPersona, selectLore, selectSamples, pickCanon, canonUsedOn, buildQualityReport,
}

/* ─────────────────── 质量门规则重导（§6.3-3「卡一改就重导」/ §8.1 单一事实来源，W2-2 收尾） ─────────────────── */

/** 规则文件路径：`<家目录>/persona/lint-rules.json`（与 `scripts/export-lint-rules.mjs` 同源）。 */
const lintRulesFile = () => join(personaDir(), 'lint-rules.json')

/** 读已有规则文件里的 mode（文件缺失 / 坏 JSON / 坏档位一律当没有）：重导默认不覆盖用户手切的档位。 */
const existingLintMode = (file) => {
  try {
    if (!existsSync(file)) return ''
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const m = String(raw?.mode ?? '').trim().toLowerCase()
    return ROLLOUT_MODES.includes(m) ? m : ''
  } catch {
    return ''
  }
}

/**
 * 卡 / 语料库一改就重导质量门规则文件（§6.3-3：挂"保存卡"同一路径；§8.1：判据只有 JS 这一份）。
 *
 * 口径与 `scripts/export-lint-rules.mjs` 完全一致：同一个 `buildLintRules`、同一份"保留已有 mode"规则、
 * 同一个原子写（tmp + rename）——同一份输入落出来的 JSON 除 `generatedAt` 时间戳外逐字段相同，
 * 脚本（既有验收口径）跑一遍也不会把门面写的结果改掉。
 *
 * 纪律（§6.3-1：绝不因规则坏了全线停摆）：**本函数不抛**。写不出来只回 `ok:false` + 原因，
 * 调用方照旧返回保存成功（`saved.ok` 保持 true）。
 *
 * @param {{card?:object|null, bank?:object|null, mode?:string}} [opts]
 *   mode 显式指定时优先（off/warn/block）；否则保留规则文件里已有的档位；都没有 → warn。
 * @returns {{ok:boolean, path:string, mode:string, version:string, written:boolean, error?:string}}
 */
export const exportLintRules = ({ card = null, bank = null, mode = '' } = {}) => {
  const file = lintRulesFile()
  // 档位解析不依赖磁盘成功与否：读文件失败也只是回落到 warn。
  const picked = normalizeRollout(mode || existingLintMode(file) || DEFAULT_ROLLOUT)
  try {
    const rules = buildLintRules({ card, bank, mode: picked }) // 判据 / 阈值 / 词表只有 lint.js 这一份
    const version = String(rules.spec || LINT_SPEC)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(rules, null, 2) + '\n', 'utf8')
      renameSync(tmp, file) // 原子替换：Python 侧不会读到半截 JSON
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* tmp 没写出来 / 删不掉都不影响结果 */ }
      throw e
    }
    return { ok: true, path: file, mode: rules.mode, version, written: true, warnings: rules.warnings || [] }
  } catch (e) {
    return {
      ok: false, path: file, mode: picked, version: LINT_SPEC, written: false,
      error: String(e?.message ?? e),
    }
  }
}

/** 保存卡（校验 + 版本快照 + 切 active 到 file），成功后自动重导质量门规则文件与运行时导出。 */
export const savePersonaCard = (card) => {
  const saved = saveCard(card)
  // 保存失败 → 原样返回（不碰规则文件）；成功后重导，重导失败也不影响 saved.ok（§6.3-1）。
  if (!saved.ok) return saved
  // 与导出脚本读同一份生效卡 / 同一份语料库，保证两条写路径落出来的规则一致。
  const act = readActive()
  const lintRules = exportLintRules({ card: loadCard(act).card || card, bank: loadBank(act) })
  // 批次 2：Python 只读 persona-runtime.json；卡一改就必须重导（失败不拖垮保存，但要留痕）。
  const runtimeExport = exportRuntime()
  return { ...saved, lintRules, runtimeExport }
}

/** 语料库条目的键（normalizeBank 的同一份桶表）。 */
const BANK_FORMS = BUCKETS

/**
 * 语料库编辑入口（控制台「语料库」页签的写路径）。
 * action：add（text 必填）/ edit（id + 可改 text/source/heat）/ remove（id，**软删除**：置 `disabled:true`）
 *        / restore（id，取消软删除）/ purge（id，物理删除，不可恢复）/ status（id + active|candidate）。
 * 写盘走 store.saveBank：preset 模式会先物化用户副本（卡+资产整体落家目录并切 file）。
 */
export const editExpressionBank = ({ action, form, id, text, source, heat, status } = {}) => {
  const act = readActive()
  const bank = normalizeBank(loadBank(act) || {})
  const f = String(form || '')
  if (!BANK_FORMS.includes(f)) return { ok: false, error: `form 必须是：${BANK_FORMS.join(' / ')}` }
  const list = bank.buckets[f] || []
  const sid = String(id || '').trim()
  const t = String(text ?? '').trim()

  if (action === 'add') {
    if (!t) return { ok: false, error: 'text 不能为空' }
    // 批次 3（设计 §7）：桶上限 200 → 500，与 loadBank 的合并上限同口径。
    if (list.length >= 500) return { ok: false, error: '这个桶已满（500 条）：先删再加' }
    const entry = {
      id: sid || `${f}#${Date.now().toString(36)}`,
      text: t, form: f,
      source: String(source || ''),
      status: ['active', 'candidate'].includes(String(status)) ? String(status) : 'active',
      len: charLen(t),
      heat: Number(heat) || 0,
      addedAt: new Date().toISOString(),
    }
    // 同 id 再说一次：如果它只是被软删了，就**恢复并更新**（而不是又造一条重复条目）
    const dup = list.find((e) => e.id === entry.id)
    if (dup && dup.disabled) {
      bank.buckets[f] = list.map((e) => (e.id === entry.id
        ? { ...e, ...entry, disabled: false, disabledAt: '', count: (Number(e.count) || 1) + 1 }
        : e))
    } else {
      if (dup) entry.id = `${entry.id}#${Date.now().toString(36)}`
      bank.buckets[f] = [...list, entry]
    }
  } else if (action === 'edit') {
    const i = list.findIndex((e) => e.id === sid)
    if (i < 0) return { ok: false, error: `找不到条目：${sid || '（空 id）'}` }
    const next = { ...list[i] }
    if (t) { next.text = t; next.len = charLen(t) }
    if (source !== undefined) next.source = String(source)
    if (heat !== undefined) next.heat = Number(heat) || 0
    bank.buckets[f] = list.map((e, j) => (j === i ? next : e))
  } else if (action === 'remove') {
    // W3-3：软删除（`disabled:true`）——控制台看到的"删掉了"，但库里还能恢复。
    // 语料是稀缺资产，误删一条要重新攒；物理删除没有 undo。
    if (!list.some((e) => e.id === sid)) return { ok: false, error: `找不到条目：${sid || '（空 id）'}` }
    bank.buckets[f] = list.map((e) => (e.id === sid ? { ...e, disabled: true, disabledAt: new Date().toISOString() } : e))
  } else if (action === 'restore') {
    if (!list.some((e) => e.id === sid)) return { ok: false, error: `找不到条目：${sid || '（空 id）'}` }
    bank.buckets[f] = list.map((e) => (e.id === sid ? { ...e, disabled: false, disabledAt: '' } : e))
  } else if (action === 'purge') {
    // 真删（不可恢复）：只给"确实不要了"的场景用；控制台默认走 remove 软删。
    if (!list.some((e) => e.id === sid)) return { ok: false, error: `找不到条目：${sid || '（空 id）'}` }
    bank.buckets[f] = list.filter((e) => e.id !== sid)
  } else if (action === 'status') {
    const i = list.findIndex((e) => e.id === sid)
    if (i < 0) return { ok: false, error: `找不到条目：${sid || '（空 id）'}` }
    if (!['active', 'candidate'].includes(String(status))) return { ok: false, error: 'status 必须是 active 或 candidate' }
    bank.buckets[f] = list.map((e, j) => (j === i ? { ...e, status: String(status) } : e))
  } else {
    return { ok: false, error: 'action 必须是 add / edit / remove / restore / purge / status' }
  }

  const saved = saveBank(bank)
  if (!saved.ok) return { ok: false, error: saved.error || '语料库保存失败' }
  const norm = normalizeBank(bank)
  const disabled = BANK_FORMS.reduce((n, k) => n + (norm.buckets[k] || []).filter((e) => e.disabled).length, 0)
  return {
    ok: true, action, form: f,
    total: norm.total, buckets: norm.buckets, updatedAt: norm.updatedAt,
    // W3-3：remove 是**软删除**（可 restore / purge）；同时报禁用条数，控制台能显示"回收站里有几条"
    soft: action === 'remove', disabled,
    materialized: saved.materialized, active: saved.active,
    // §8.1：`bank.active` 是 L4 反抄快照的输入 —— 语料库一改就重导，Python 侧不会还在比旧库。
    // 同样只加字段不改原行为；写不出来只回 lintRules.ok=false，不影响上面已成功的保存。
    lintRules: exportLintRules({ card: loadCard(readActive()).card, bank: norm }),
    // 批次 2：语料库也是导出文件的一部分（Python 只读导出），一改就重导。
    runtimeExport: exportRuntime(),
  }
}

/**
 * 见闻索引编辑入口（控制台「见闻库」页签的写路径；索引住在卡里 → 走整卡保存，自动出版本快照）。
 * action：add（id/keys/oneLine）/ edit（id + 可改 keys/oneLine）/ remove（id，**软删除**）/ restore（id）/ purge（id）。
 */
export const editLoreIndex = ({ action, id, keys, oneLine } = {}) => {
  const mat = materializeUserCopy()
  if (mat.error) return { ok: false, error: mat.error }
  const { card, error } = loadCard(readActive())
  if (!card) return { ok: false, error: error || '人设卡读不到' }
  const list = Array.isArray(card.loreIndex) ? card.loreIndex : []
  const sid = String(id || '').trim()
  const toKeys = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，\s]+/)).map((x) => String(x).trim()).filter(Boolean)

  if (action === 'add') {
    if (!/^[\w-]{1,64}$/.test(sid)) return { ok: false, error: 'id 只允许字母、数字、下划线、连字符（≤64）' }
    if (list.some((l) => l.id === sid)) return { ok: false, error: `id 已存在：${sid}` }
    const entry = { id: sid, keys: toKeys(keys), oneLine: String(oneLine || '').trim() }
    const v = validateLoreEntry(entry)
    if (!v.ok) return { ok: false, error: v.errors.join('；') }
    card.loreIndex = [...list, entry]
  } else if (action === 'edit') {
    const i = list.findIndex((l) => l.id === sid)
    if (i < 0) return { ok: false, error: `找不到见闻：${sid || '（空 id）'}` }
    const next = { ...list[i] }
    if (keys !== undefined) next.keys = toKeys(keys)
    if (oneLine !== undefined) next.oneLine = String(oneLine).trim()
    const v = validateLoreEntry(next)
    if (!v.ok) return { ok: false, error: v.errors.join('；') }
    card.loreIndex = list.map((l, j) => (j === i ? next : l))
  } else if (action === 'remove') {
    // W3-3：软删除。控制台"删掉了"，但卡里仍留着这条（能恢复），编译时由 resolveLoreIndex 跳过。
    if (!list.some((l) => l.id === sid)) return { ok: false, error: `找不到见闻：${sid || '（空 id）'}` }
    card.loreIndex = list.map((l) => (l.id === sid ? { ...l, disabled: true, disabledAt: new Date().toISOString() } : l))
  } else if (action === 'restore') {
    if (!list.some((l) => l.id === sid)) return { ok: false, error: `找不到见闻：${sid || '（空 id）'}` }
    card.loreIndex = list.map((l) => (l.id === sid ? { ...l, disabled: false, disabledAt: '' } : l))
  } else if (action === 'purge') {
    if (!list.some((l) => l.id === sid)) return { ok: false, error: `找不到见闻：${sid || '（空 id）'}` }
    card.loreIndex = list.filter((l) => l.id !== sid)
  } else {
    return { ok: false, error: 'action 必须是 add / edit / remove / restore / purge' }
  }

  const saved = savePersonaCard(card)
  if (!saved.ok) {
    return { ok: false, error: (saved.errors || []).map((x) => (x.path ? x.path + '：' : '') + x.msg).join('；') || '卡片保存失败' }
  }
  return { ok: true, action, count: (card.loreIndex || []).length, snapshot: saved.snapshot || '', materialized: mat.materialized }
}

/** 人设健康状况：给诊断/控制台用的一行摘要。 */
export const personaHealth = ({ cfg = {} } = {}) => {
  const raw = String(cfg?.personaPrompt ?? '').trim()
  // W3-5 / B2-9：legacy **不再无条件 ok:true**。
  // 旧实现只要 personaPrompt 非空就返回 ok，于是「路径写错 / 文件被删」在控制台永远是绿的。
  if (raw) {
    const presetReq = presetRefOf(raw)
    if (presetReq) {
      const { card, path, error } = loadCard({ mode: 'preset', presetId: presetReq })
      if (!card) return { mode: 'missing', ok: false, detail: `personaPrompt=preset:${presetReq} 读不到（${error || '预设缺失'}）`, path: path || '' }
      const v = validateCard(card)
      return {
        mode: 'card', ok: v.ok,
        detail: `${card.id}@${card.version}（personaPrompt=preset:${presetReq} → 卡链路，${injectedText(card).length} 字符）`,
        path, source: 'preset', errors: v.errors, warnings: v.warnings,
      }
    }
    const leg = loadLegacy(raw, { roots: legacyRoots() })
    if (leg.text) {
      return {
        mode: 'legacy', ok: true, source: leg.source, deprecated: true,
        detail: `旧格式人设（${leg.source === 'file' ? '读自文件' : '内联正文'}，${leg.text.length} 字符；${LEGACY_DEPRECATED_NOTE}）`,
      }
    }
    return {
      mode: 'missing', ok: false, source: leg.source,
      detail: `${leg.note || 'personaPrompt 解析失败'} —— 值班时会回落卡链路`,
    }
  }
  const act = readActive()
  const { card, source, path, error } = loadCard(act)
  if (!card) return { mode: 'missing', ok: false, detail: error || '人设卡读不到', path }
  const v = validateCard(card)
  const l0 = l0Checks(card)
  return {
    mode: 'card',
    ok: v.ok && l0.ok,
    detail: `${card.id}@${card.version}（${source}，${injectedText(card).length} 字符）`,
    path,
    source,
    errors: v.errors,
    warnings: v.warnings,
    l0,
  }
}
