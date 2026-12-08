// 批次 2：运行时四段入口 + JS→Python 导出契约 + growth 下线后的采集便签语义
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'bf-runtime-'))
process.env.BILI_FENSHEN_HOME = HOME

const {
  exportRuntime, runtimeExportStatus, ensureRuntimeExport, RUNTIME_SPEC,
  loadPersona, selectPersona, runPersona, previewPersona,
  savePersonaCard, editExpressionBank, buildQualityReport,
} = await import('../lib/persona/index.js')
const { runtimeExportFile } = await import('../lib/persona/runtime.js')
const { smokeCard } = await import('./fixtures/persona/smoke-card.js')
const { deriveState } = await import('../lib/persona/state.js')

after(() => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* 清理失败不掩盖结果 */ } })

const persona = () => join(HOME, 'persona')

/** 写一张 file 模式卡（含 disabled 见闻与软删语料），并切 active。 */
const setupFile = (version = '2.0.0') => {
  const card = smokeCard()
  card.version = version
  card.loreIndex = [
    { id: 'fresh-lore', keys: ['新鲜'], oneLine: '一条新鲜见闻' },
    { id: 'dead-lore', keys: ['停用'], oneLine: '一条停用见闻', disabled: true },
  ]
  mkdirSync(join(persona(), 'lore'), { recursive: true })
  writeFileSync(join(persona(), 'card.json'), JSON.stringify(card, null, 2), 'utf8')
  writeFileSync(join(persona(), 'active.json'), JSON.stringify({ mode: 'file', path: join(persona(), 'card.json') }), 'utf8')
  writeFileSync(join(persona(), 'expression-bank.json'), JSON.stringify({
    spec: 'bili-fenshen.expression-bank/v1',
    updatedAt: '2026-12-08T00:00:00Z',
    buckets: {
      reaction: [
        { text: '活跃条目', status: 'active', source: 't' },
        { text: '停用条目', status: 'active', source: 't', disabled: true },
      ],
    },
  }, null, 2), 'utf8')
  return card
}

const readExport = () => JSON.parse(readFileSync(runtimeExportFile(), 'utf8'))

test('导出：spec/source/files/card/bank 形状符合 §6.1，disabled 原样保留', () => {
  setupFile('2.1.0')
  const out = exportRuntime()
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.path, runtimeExportFile())
  const doc = readExport()
  assert.equal(doc.spec, RUNTIME_SPEC)
  assert.ok(!Number.isNaN(Date.parse(doc.generatedAt)))
  assert.equal(doc.source.mode, 'file')
  assert.equal(doc.source.tag, 'smoke@2.1.0')
  assert.ok(doc.source.assetsDir.endsWith('persona'))
  assert.equal(doc.card.id, 'smoke')
  assert.deepEqual(doc.card.loreIndex.map((e) => [e.id, e.disabled]), [['fresh-lore', false], ['dead-lore', true]])
  assert.equal(doc.bank.spec, 'bili-fenshen.expression-bank/v1')
  assert.ok(doc.bank.entries.some((e) => e.text === '活跃条目' && e.form === 'reaction'))
  assert.ok(doc.bank.entries.some((e) => e.text === '停用条目' && e.disabled === true))
  assert.equal(doc.files.card.path, join(persona(), 'card.json'))
  assert.ok(doc.files.bank.path.endsWith('expression-bank.json'))
  assert.equal(doc.lint.ref, 'lint-rules.json')
})

test('状态：刚导出的文件新鲜；卡文件后改 ⇒ stale 并给出原因', () => {
  setupFile('2.2.0')
  exportRuntime()
  const fresh = runtimeExportStatus()
  assert.equal(fresh.ok, true)
  assert.equal(fresh.present, true)
  assert.equal(fresh.stale, false, JSON.stringify(fresh.reasons))

  const future = new Date(Date.now() + 10_000)
  utimesSync(join(persona(), 'card.json'), future, future)
  const stale = runtimeExportStatus()
  assert.equal(stale.ok, true)
  assert.equal(stale.stale, true)
  assert.ok(stale.reasons.some((r) => /card 文件已更新/.test(r)), JSON.stringify(stale.reasons))
})

test('自愈：缺失/过期才重导，新鲜时不重复写', () => {
  setupFile('2.3.0')
  rmSync(runtimeExportFile(), { force: true })
  const first = ensureRuntimeExport()
  assert.equal(first.exported, true)
  assert.equal(first.status.ok, true)

  const second = ensureRuntimeExport()
  assert.equal(second.exported, false, '新鲜的导出不该每轮重写')

  const future = new Date(Date.now() + 10_000)
  utimesSync(join(persona(), 'card.json'), future, future)
  const third = ensureRuntimeExport()
  assert.equal(third.exported, true)
  assert.equal(third.status.stale, false)
})

test('触发器：保存卡 / 改语料库都会重导', () => {
  const card = setupFile('2.4.0')
  exportRuntime()
  rmSync(runtimeExportFile(), { force: true })

  card.version = '2.4.1'
  const saved = savePersonaCard(card)
  assert.equal(saved.ok, true, JSON.stringify(saved.errors || []))
  assert.equal(saved.runtimeExport?.ok, true)
  assert.equal(readExport().source.tag, 'smoke@2.4.1')

  rmSync(runtimeExportFile(), { force: true })
  const bank = editExpressionBank({ action: 'add', form: 'question', text: '新加一条问句' })
  assert.equal(bank.ok, true, JSON.stringify(bank))
  assert.equal(bank.runtimeExport?.ok, true)
  assert.ok(readExport().bank.entries.some((e) => e.text === '新加一条问句' && e.form === 'question'))
})

test('四段入口：load 只取数、select 纯选择、run 与 preview 同源', () => {
  setupFile('2.5.0')
  const now = new Date(2026, 11, 8, 15, 0)
  const input = loadPersona({ events: [], now })
  assert.equal(input.card.id, 'smoke')
  assert.ok(input.state && input.bank)
  assert.ok(input.memory && input.checkup)
  assert.equal(input.modes.comment, 100)

  const state = deriveState({ events: [], card: input.card, now })
  const a = selectPersona(input.card, { state, bank: input.bank, roundId: 'R', now })
  const b = selectPersona(input.card, { state, bank: input.bank, roundId: 'R', now })
  assert.deepEqual(a.used, b.used, '选择必须确定')
  assert.equal(a.targetForm, b.targetForm)
  assert.ok(a.lore.usedIds.every((id) => !a.lore.entries.find((e) => e.id === id)?.usedToday))

  const live = runPersona({ events: [], now, roundId: 'R', modes: 'card' })
  const pre = previewPersona({ events: [], now, roundId: 'R' })
  assert.equal(pre.before, live.before)
  assert.equal(pre.after, live.after)
  assert.equal(live.c3Hints, undefined, 'c3 伪通道已删除')
})

test('质量报告：体检 + 换卡 + 最近注入归因，空账本不炸', () => {
  setupFile('2.6.0')
  const r = buildQualityReport({ events: [], card: smokeCard(), now: new Date(2026, 11, 8, 15, 0) })
  assert.equal(r.ok, true)
  assert.equal(r.windowDays, 14)
  assert.equal(r.n, 0)
  assert.equal(r.level, 'ok')
  assert.ok(Array.isArray(r.tags))
  assert.equal(r.lastInject, null)
  assert.deepEqual(r.lastHits, [])
})

test('legacy 标 deprecated：仍可工作，但结果与健康检查都带弃用标记', () => {
  const legacyPath = join(HOME, 'legacy-persona.md')
  writeFileSync(legacyPath, '你是一个测试人设。\n按这个来说话。', 'utf8')
  const r = runPersona({ cfg: { personaPrompt: legacyPath }, roundId: 'L1' })
  assert.equal(r.mode, 'legacy')
  assert.equal(r.deprecated, true)
  assert.ok(r.notes.some((n) => /已弃用/.test(n)))
})
