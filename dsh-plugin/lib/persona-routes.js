/**
 * 人设工作室的 HTTP 端点（2026-12-03 从 index.js 的 legacyHandle 原样迁出）。
 *
 * 为什么要迁：index.js 是宿主装配层，这 14 条端点却是「请求 → lib/persona 调用」的薄胶水，
 * 和 lib/api.js 同构；放在 index.js 里只能靠起宿主的集成测试覆盖，也没法单独构造依赖。
 * 迁出后 index.js 少约 300 行，端点可以用假的 cfg/readEvents/log 单测。
 *
 * 行为逐字保留（含 W3-3 的删前留痕 / 孤儿扫描、W5-3 的动态 import 降级）。
 * 返回 `{ handle, paths }`：handle(req, res, url) 命中路径 ⇒ true（并已结束响应），否则 false。
 */
import { existsSync, readFileSync, readdirSync, copyFileSync, unlinkSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { windowPool } from './overview.js'
import {
  personaHealth, previewPersona, listPresets, savePersonaCard, loadBank, bankStats,
  readActive, writeActive, loadCard, listVersions, readVersion, normalizeBank, resolveLoreIndex, lorePath, loadState,
  editExpressionBank, editLoreIndex, writeLoreBody, materializeUserCopy,
  exportLintRules, exportRuntime, runtimeExportStatus,
} from './persona/index.js'
import { resolveBudget, BUDGET, TOTAL_MAX } from './persona/budget.js'

const PREFIX = '/api/bili-fenshen/persona'
/** 本模块拥有的全部路径（index.js 的 ROUTE_PATHS 直接展开它，注册 exact 路由用） */
export const PERSONA_ROUTE_PATHS = Object.freeze([
  PREFIX, PREFIX + '/preview', PREFIX + '/preset', PREFIX + '/expression', PREFIX + '/lore',
  PREFIX + '/versions', PREFIX + '/versions/restore', PREFIX + '/checkup', PREFIX + '/history',
  PREFIX + '/export',
])
const PATH_SET = new Set(PERSONA_ROUTE_PATHS)

/* ───────────────────────── 素材留痕 / 孤儿扫描（W3-3，端点层） ─────────────────────────
 * lib 层已经把「删除」改成软删除（`disabled:true`，可 restore / purge）。端点层补两件事：
 *   ① 删前留痕：把整份文件复制成 `<file>.bak-<ts>`，只保留最近 3 份 —— 软删也留，物理删（purge）更要留；
 *   ② 孤儿扫描：`persona/lore/*.md` 里不在 loreIndex 的（有正文没索引），以及 loreIndex 引用了不存在正文的。
 * 为什么在端点层做：lib 层是纯存取，不该知道"控制台点删除"的时间点；备份应该正好发生在删除动作之前。
 */

/** 备份文件的保留份数（超出按文件名时间戳倒序删最旧的）。 */
const BAK_KEEP = 3

const pruneBackups = (file, keep = BAK_KEEP) => {
  try {
    const dir = dirname(file)
    const base = basename(file)
    const baks = readdirSync(dir)
      .filter((f) => f.startsWith(`${base}.bak-`))
      .sort()          // 文件名里是紧凑时间戳（20261028T231200），字典序 = 时间序
      .reverse()
    for (const f of baks.slice(keep)) {
      try { unlinkSync(join(dir, f)) } catch { /* 删不掉就算了，别影响主流程 */ }
    }
  } catch { /* 目录不存在 / 读不到：没有备份可清 */ }
}

/**
 * 写一份 `<file>.bak-<ts>` 快照（文件不存在就跳过），并清理到只留最近 `keep` 份。
 * @returns {boolean} 是否真的产出了备份
 */
const backupFileKeep = (file, keep = BAK_KEEP) => {
  try {
    if (!existsSync(file)) return false
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '') // 20261028T231200
    const target = `${file}.bak-${stamp}`
    if (!existsSync(target)) copyFileSync(file, target)
    pruneBackups(file, keep)
    return true
  } catch { return false }
}

/** 当前用户素材目录（preset 模式没有用户副本，只有物化之后才有）。 */
const personaAssetPathsFor = (home) => {
  const dir = join(home, 'persona')
  return {
    dir,
    bankFile: join(dir, 'expression-bank.json'),
    cardFile: join(dir, 'card.json'),
    loreDir: join(dir, 'lore'),
  }
}

/**
 * 孤儿扫描（W3-3）：只读、不抛。
 *  - bodiesWithoutIndex：`<家目录>/persona/lore/*.md` 有正文，但当前 loreIndex 里没有这个 id（purge 后残留 / 手放的文件）
 *  - indexWithoutBody：loreIndex 条目（未软删）指向的正文文件不存在（迁移漏拷 / 误删）
 */
const scanPersonaLoreOrphansFor = (home) => {
  const out = { bodiesWithoutIndex: [], indexWithoutBody: [], scannedAt: new Date().toISOString() }
  try {
    const p = personaAssetPathsFor(home)
    let bodies = []
    try {
      bodies = readdirSync(p.loreDir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''))
    } catch { /* 没有 lore 目录 = 没有用户正文 */ }
    const active = readActive()
    const loaded = loadCard(active)
    // 「有正文没索引」按**卡里的原始 loreIndex**（含软删 disabled 条目）判定：
    // 软删除只是"控制台里隐藏"，正文是故意留着的（restore 用），不能算孤儿。
    const rawIndex = Array.isArray(loaded.card?.loreIndex) ? loaded.card.loreIndex : []
    const rawIds = new Set(rawIndex.map((l) => String(l?.id || '')))
    out.bodiesWithoutIndex = bodies.filter((id) => !rawIds.has(id)).sort()
    // 「有索引没正文」只看**生效**条目（disabled 的不参与编译，正文缺失不算问题）
    const entries = resolveLoreIndex(loaded.card || {}, loadState()) || []
    for (const e of entries) {
      const id = String(e?.id || '')
      if (!id) continue
      if (!existsSync(lorePath(id, active))) out.indexWithoutBody.push(id)
    }
    out.indexWithoutBody.sort()
  } catch { /* 扫描失败不能 500，也不能挡住删除 */ }
  return out
}

/** 孤儿扫描结果的日志行（为空就不吵）。 */
const logLoreOrphans = (logFn, orphans, where = '') => {
  try {
    const a = orphans?.bodiesWithoutIndex || []
    const b = orphans?.indexWithoutBody || []
    if (!a.length && !b.length) return
    logFn(`人设素材孤儿${where ? `（${where}）` : ''}：有正文无索引 ${a.length ? a.join('、') : '无'}；有索引无正文 ${b.length ? b.join('、') : '无'}`)
  } catch { /* 兜住 */ }
}


export function createPersonaRoutes(deps) {
  const sendJson = deps.sendJson
  const readBody = deps.readBody
  const log = deps.log
  const effCfg = deps.cfg
  const readLedger = deps.readEvents

  async function dispatch(req, res, url) {
    const path = url.pathname
    // ── 人设工作室：读数据 + 预设切换 + 卡保存/版本回滚 + 语料库/见闻库人工编辑 ──
    //   （语料库编辑 = POST /persona/expression；见闻索引编辑 = POST /persona/lore（走整卡快照）；
    //     见闻正文写盘 = PUT /persona/lore。首次编辑自动物化用户副本：preset → file 模式。）
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona') {
      try {
        const cfg = effCfg()
        const active = readActive()
        const bank = loadBank(active)
        const loaded = loadCard(active)
        return sendJson(res, 200, {
          ok: true,
          active,
          card: loaded.card || null,
          cardSource: { source: loaded.source, path: loaded.path, error: loaded.error || null },
          health: personaHealth({ cfg }),
          presets: listPresets(),
          bank: bankStats(bank || {}),
          versions: listVersions().slice(0, 20).map((v) => ({ name: v.name, mtime: v.mtime })),
          // 批次 2：Python 侧读的导出文件状态（控制台可提示"已过期，请重新导出"）
          runtime: runtimeExportStatus(),
          // W1-3：预算面板也读卡（`card.render.budget` 优先，缺省回落 budget.js），否则"卡改了面板不变"
          budget: {
            blocks: loaded.card ? { ...resolveBudget(loaded.card) } : { ...BUDGET },
            totalMax: TOTAL_MAX,
          },
        })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/preview') {
      try { return sendJson(res, 200, previewPersona({ cfg: effCfg(), events: readLedger() })) }
      catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    // ── W5-3 服务端两个端点（体检 / 换卡对比）──
    // ⚠️ 纯函数由 lib/persona/{checkup,tagstats}.js 提供，**必须动态 import + try/catch**：
    //    顶层静态 import 会在模块还没落地时让整个 index.js 加载失败（全站测试一起红）。
    //    文件缺失 ⇒ 200 + ok:true + 空结构（绝不 500），文件一落地自动切真实现（import 有模块缓存）。
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/checkup') {
      const empty = { ok: true, windowDays: 14, n: 0, metrics: null, baseline: null, verdict: { level: 'ok', reasons: ['体检模块未就绪'] }, samples: [] }
      try {
        const mod = await import('./persona/checkup.js').catch(() => null)
        if (!mod || typeof mod.buildCheckup !== 'function') return sendJson(res, 200, empty)
        const now = new Date()
        const out = mod.buildCheckup({
          // 体检只看近 14 天：先切窗口子集再算（10 万行账本不整扫）
          events: windowPool(readLedger(), now, 14),
          now,
          windowDays: 14,
          limit: 20,
          card: loadCard(readActive()).card,
        }) || {}
        return sendJson(res, 200, {
          ok: true,
          windowDays: Number.isFinite(Number(out.windowDays)) ? Number(out.windowDays) : 14,
          n: Number(out.n) || 0,
          metrics: out.metrics || null,
          baseline: out.baseline || null,
          verdict: out.verdict || { level: 'ok', reasons: [] },
          samples: Array.isArray(out.samples) ? out.samples : [],
        })
      } catch (e) {
        log(`体检端点失败（已降级为空结构）：${e?.message ?? e}`)
        return sendJson(res, 200, empty)
      }
    }
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/history') {
      const empty = { ok: true, tags: [] }
      try {
        const mod = await import('./persona/tagstats.js').catch(() => null)
        if (!mod || typeof mod.buildTagStats !== 'function') return sendJson(res, 200, empty)
        const out = mod.buildTagStats({ events: readLedger(), limitPerTag: 3 }) || {}
        return sendJson(res, 200, { ok: true, tags: Array.isArray(out.tags) ? out.tags : [] })
      } catch (e) {
        log(`换卡对比端点失败（已降级为空结构）：${e?.message ?? e}`)
        return sendJson(res, 200, empty)
      }
    }
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/expression') {
      try {
        const bank = loadBank(readActive())
        const norm = normalizeBank(bank || {})
        return sendJson(res, 200, { ok: true, total: norm.total, buckets: norm.buckets, updatedAt: norm.updatedAt })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/lore') {
      try {
        const active = readActive()
        const loaded = loadCard(active)
        if (!loaded.card) return sendJson(res, 404, { ok: false, error: loaded.error || '人设卡读不到' })
        // W3-3：列表接口要能看到回收站里的条目（disabled:true），但**编译**永远用默认值（跳过）。
        const entries = resolveLoreIndex(loaded.card, loadState(), new Date(), { includeDisabled: true }).map((e) => {
          const p = lorePath(e.id, active)
          let body = ''
          try { body = readFileSync(p, 'utf8') } catch { /* 正文可缺，索引仍可用 */ }
          return { ...e, path: p, chars: body.length, body }
        })
        // W3-3：孤儿扫描结果随索引一起回（控制台可提示"有正文没索引 / 有索引没正文"），同时写日志
        const orphans = scanPersonaLoreOrphansFor(deps.home)
        logLoreOrphans(log, orphans, 'GET persona/lore')
        return sendJson(res, 200, { ok: true, entries, orphans })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'POST' && path === '/api/bili-fenshen/persona/expression') {
      try {
        const body = await readBody(req)
        // ⭐ W3-3：删除类动作（软删 remove / 物理删 purge）前先留痕 `<file>.bak-<ts>`（保留最近 3 份）。
        //    preset 模式先物化用户副本，否则备份到的是内置包里的只读资产、而且随后写的是家目录副本。
        const act = String(body?.action || '')
        if (act === 'remove' || act === 'purge') {
          try { materializeUserCopy() } catch { /* 兜住：物化失败后面 editExpressionBank 自己会报 */ }
          const bak = backupFileKeep(personaAssetPathsFor(deps.home).bankFile)
          if (bak) log(`语料库${act === 'purge' ? '物理删除' : '软删除'}前已留痕（.bak-<ts>，保留 ${BAK_KEEP} 份）`)
        }
        const out = editExpressionBank(body || {})
        if (!out.ok) return sendJson(res, 400, { ok: false, error: out.error || '语料库更新失败' })
        log(`语料库已更新（${out.action} / ${out.form}）：共 ${out.total} 条${out.soft ? `，回收站 ${out.disabled ?? 0} 条（可 restore）` : ''}`)
        // 语料库的 bank.active 是 L4 反抄快照的输入 ⇒ 改了库就重导规则文件（同样失败不拖垮）
        if (out.lintRules && out.lintRules.ok === false) log(`⚠️ 质量门规则重导失败（语料库已更新）：${out.lintRules.error}`)
        if (out.runtimeExport && out.runtimeExport.ok === false) log(`⚠️ 运行时导出失败（语料库已更新，Python 侧仍用旧导出）：${out.runtimeExport.error}`)
        return sendJson(res, 200, {
          ok: true, action: out.action, form: out.form,
          total: out.total, buckets: out.buckets, updatedAt: out.updatedAt,
          // W3-3：remove = 软删除（客户端据此显示「已移入回收站（可恢复）」）；disabled = 回收站条数
          soft: out.soft === true, disabled: Number(out.disabled) || 0,
          materialized: out.materialized, active: out.active,
          lintRules: out.lintRules || null, runtimeExport: out.runtimeExport || null,
        })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'POST' && path === '/api/bili-fenshen/persona/lore') {
      try {
        const body = await readBody(req)
        const act = String(body?.action || '')
        const sid = String(body?.id || '').trim()
        // ⭐ W3-3：删前留痕。索引住在卡里 ⇒ 备份 card.json；purge 会物理丢索引，
        //    正文文件也一并挪成 .bak-<ts> 再删（软删除 remove 保留正文，restore 才有东西可恢复）。
        if (act === 'remove' || act === 'purge') {
          try { materializeUserCopy() } catch { /* 兜住 */ }
          const p = personaAssetPathsFor(deps.home)
          if (backupFileKeep(p.cardFile)) log(`见闻索引${act === 'purge' ? '物理删除' : '软删除'}前已留痕（card.json.bak-<ts>）`)
          if (act === 'purge' && /^[\w-]{1,64}$/.test(sid)) {
            const bodyFile = join(p.loreDir, `${sid}.md`)
            if (backupFileKeep(bodyFile)) {
              try { unlinkSync(bodyFile) } catch { /* 删不掉就留着，孤儿扫描会报出来 */ }
              log(`见闻正文已归档为 .bak（${sid}），原文件移除`)
            }
          }
        }
        const out = editLoreIndex(body || {})
        if (!out.ok) return sendJson(res, 400, { ok: false, error: out.error || '见闻索引更新失败' })
        const orphans = scanPersonaLoreOrphansFor(deps.home)
        logLoreOrphans(log, orphans, `POST persona/lore ${out.action}`)
        log(`见闻索引已更新（${out.action}）：共 ${out.count} 条`)
        return sendJson(res, 200, {
          ok: true, action: out.action, count: out.count, snapshot: out.snapshot || '',
          soft: out.action === 'remove', materialized: out.materialized, orphans,
        })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'PUT' && path === '/api/bili-fenshen/persona/lore') {
      try {
        const body = await readBody(req)
        const out = writeLoreBody(String(body?.id || ''), body?.body ?? '')
        if (!out.ok) return sendJson(res, 400, { ok: false, error: out.error })
        log(`见闻正文已保存：${String(body?.id || '')}`)
        return sendJson(res, 200, { ok: true, file: out.file, materialized: out.materialized })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'GET' && path === '/api/bili-fenshen/persona/versions') {
      try {
        return sendJson(res, 200, { ok: true, versions: listVersions().map((v) => ({ name: v.name, mtime: v.mtime })) })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'PUT' && path === '/api/bili-fenshen/persona') {
      try {
        const body = await readBody(req)
        const card = body?.card || body
        const out = savePersonaCard(card)
        if (!out.ok) return sendJson(res, 400, { ok: false, errors: out.errors || [], warnings: out.warnings || [] })
        log('人设卡已保存（控制台）')
        // W2-2 收尾：保存卡会**顺带重导** lint-rules.json（§6.3「卡一改就重导」）。
        // 规则写失败绝不能拖垮保存，但必须留痕 —— 否则规则坏了是静默放行，没人知道。
        if (out.lintRules && out.lintRules.ok === false) log(`⚠️ 质量门规则重导失败（卡已保存，Python 侧仍用旧规则）：${out.lintRules.error}`)
        else if (out.lintRules?.warnings?.length) log(`⚠️ 质量门规则告警：${out.lintRules.warnings.map((w) => w.msg).join('；')}`)
        return sendJson(res, 200, {
          ok: true, warnings: out.warnings || [], snapshot: out.snapshot || '', active: readActive(),
          lintRules: out.lintRules || null, runtimeExport: out.runtimeExport || null,
        })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'POST' && path === '/api/bili-fenshen/persona/versions/restore') {
      try {
        const body = await readBody(req)
        const snap = readVersion(body?.name)
        if (!snap) return sendJson(res, 400, { ok: false, error: '找不到这个版本快照' })
        const out = savePersonaCard(snap)
        if (!out.ok) return sendJson(res, 400, { ok: false, errors: out.errors || [] })
        log('人设版本已回滚：' + String(body?.name || ''))
        if (out.lintRules && out.lintRules.ok === false) log(`⚠️ 质量门规则重导失败（版本已回滚，Python 侧仍用旧规则）：${out.lintRules.error}`)
        return sendJson(res, 200, { ok: true, snapshot: out.snapshot || '', active: readActive(), lintRules: out.lintRules || null, runtimeExport: out.runtimeExport || null })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'POST' && path === '/api/bili-fenshen/persona/export') {
      try {
        // 控制台「重新导出」：规则文件与 persona-runtime.json 一起重导，保证 Python 侧口径同步。
        const lintRules = exportLintRules({ card: loadCard().card, bank: loadBank() })
        const runtime = exportRuntime()
        if (runtime.ok !== true) return sendJson(res, 500, { ok: false, error: runtime.error || '导出失败', runtime })
        log('人设运行时导出已手动重导（persona-runtime.json）')
        return sendJson(res, 200, { ok: true, runtime, lintRules, status: runtimeExportStatus() })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }
    if (req.method === 'POST' && path === '/api/bili-fenshen/persona/preset') {
      try {
        const id = String(url.searchParams.get('id') || '').trim()
        if (!listPresets().some((p) => p.id === id)) {
          return sendJson(res, 400, { ok: false, error: `没有这个预设：${id}` })
        }
        writeActive({ mode: 'preset', presetId: id })
        // P0-5：切换预设后必须重导 lint-rules.json。旧实现只改 active，Python 继续拿上
        // 一张卡的禁用词/红线跑质量门——"卡换了、门没换"。重导失败不影响切换，但要留痕。
        const lintRules = exportLintRules({ card: loadCard().card, bank: loadBank() })
        if (lintRules.ok === false) log(`⚠️ 质量门规则重导失败（已切换预设 ${id}，Python 侧仍用旧规则）：${lintRules.error}`)
        else if (lintRules.warnings?.length) log(`⚠️ 质量门规则告警：${lintRules.warnings.map((w) => w.msg).join('；')}`)
        // 批次 2：切换预设后 Python 读的导出文件必须换成新卡（失败不拖垮切换，但要留痕）。
        const runtimeExport = exportRuntime()
        if (runtimeExport.ok !== true) log(`⚠️ 运行时导出失败（已切换预设 ${id}，Python 侧仍用旧导出）：${runtimeExport.error}`)
        log(`人设已切换为预设 ${id}（操作台）`)
        return sendJson(res, 200, { ok: true, active: readActive(), health: personaHealth({ cfg: effCfg() }), lintRules, runtimeExport })
      } catch (e) { return sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }) }
    }

  }

  return {
    /** 命中本模块的路径 ⇒ 处理并返回 true；否则 false（调用方继续走自己的 404） */
    async handle(req, res, url) {
      if (!PATH_SET.has(url.pathname)) return false
      await dispatch(req, res, url)
      return true
    },
    paths: PERSONA_ROUTE_PATHS,
  }
}
