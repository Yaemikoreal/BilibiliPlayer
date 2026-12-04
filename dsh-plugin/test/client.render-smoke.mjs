// 渲染冒烟测试：真 React 18 + react-dom/server 渲染 ConsolePage / SettingsEntry 的静态壳。
// 拦截 fetch 返回 fixture 数据；document/window 桩掉。捕获 h() 调用层的运行时错误。
//
// v5：断言按 3 页签（今日 / 记录 / 配置）重写；v4 的「每页唯一 h1 + intro + 工具条」随吸顶栏一并取消。
//     ①唯一 h1 页标题 ②页头 intro ③主操作按钮 ④首屏关键块。
// 断言：数字带配额上限、记录页阶段轨人话时间、配置页 5 组、渐进披露（禁令默认收起）。
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import {
  FIX, RUNNING_LIVE, RUNNING_OVERVIEW, MISSING_PROACTIVE_OVERVIEW,
  PERSONA_CHECKUP_EMPTY, PERSONA_HISTORY_EMPTY, NO_PERSONA_INJECT_OVERVIEW,
  NO_SPEAK_GATE_OVERVIEW, ENFORCE_GATE_OVERVIEW, FORCED_GATE_OVERVIEW, PARTIAL_GATE_OVERVIEW,
} from './fixtures/console-fixtures.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = dirname(here)
// react 装在临时目录（bf-react-smoke）
const reactRequire = createRequire(join(tmpdir(), 'bf-react-smoke', 'package.json'))
const React = reactRequire('react')
const { renderToString } = reactRequire('react-dom/server')

globalThis.window = {
  __ModuleLoader__: { load: (def) => { globalThis.__plugin = def.factory((spec) => { if (spec === 'react') return React; throw new Error('unexpected require ' + spec) }) } },
  open: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  CustomEvent: class {},
}
globalThis.document = {
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ dataset: {}, style: {} }),
  head: { appendChild: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  hidden: false,
  body: { style: {} },
  activeElement: null,
}
/** W4-4：统计 fetch 次数，用来断言 30s 内同一 key 不重复打。 */
let fetchCount = 0
globalThis.fetch = async (path) => {
  fetchCount++
  const clean = String(path).split('?')[0]
  const key = clean.replace(/^\/api\/bili-fenshen/, '')
  // FIX 的 key 带 /api/bili-fenshen 前缀；两种都查，保证真发请求的路径也能取到数据
  const data = FIX[clean] ?? FIX[key]
  return { json: async () => data ?? {}, ok: true }
}
// navigator 在 Node 22 是只读 getter —— 用 defineProperty 覆盖（client.js 只在 LogPane 里用到）
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: () => {} } }, configurable: true })

// ── 加载 client.js ──
const code = (await import('node:fs')).readFileSync(join(pluginDir, 'client.js'), 'utf8')
const sandbox = { window: globalThis.window, console, setInterval, clearInterval, setTimeout, clearTimeout, fetch: globalThis.fetch, navigator: globalThis.navigator, document: globalThis.document, __BF_TEST__: true }
vm.createContext(sandbox)
vm.runInContext(code, sandbox)
const plugin = globalThis.__plugin
if (!plugin) { console.error('FAIL: client.js 未注册'); process.exit(1) }

// ── 捕获注册的组件（同名 key 会覆盖，所以按槽位名分开收集） ──
const collected = []
const fakeSlots = {
  inject(name, reg) {
    const r = reg()
    const consume = (x) => collected.push({ name, ...x })
    if (r && typeof r.next === 'function') { for (const item of r) consume(item) } else consume(r)
  },
  register(def, comp) { return { ...def, component: comp } },
}
plugin.apply({ slots: fakeSlots, get: () => null })

const mainComp = collected.find((x) => x.name === 'main')?.component
const settingsComp = collected.find((x) => x.name === 'settings.section')?.component

/* ═══════════════════════ v5 断言（3 页签：今日 / 记录 / 配置） ═══════════════════════
 * 原则同 v4：每页断言「页签、主操作、首屏关键块」；另外守三条与版本无关的纪律——
 *   ① 空数据 / 首帧不许谎报故障  ② 压审熔断必须出声  ③ 发言门控「观察中 ≠ 在拦截」。
 */
let bad = 0
const check = (name, fn) => {
  try {
    const html = fn()
    if (typeof html !== 'string' || html.length < 10) throw new Error('empty render')
    console.log(`✓ ${name}（${html.length} chars）`)
    return html
  } catch (e) {
    console.log(`✗ FAIL ${name} —— ${e?.stack?.split('\n').slice(0, 3).join(' | ')}`)
    bad++
    return ''
  }
}
const expectAll = (label, html, markers) => {
  for (const marker of markers) {
    if (!html.includes(marker)) { console.log(`✗ FAIL ${label}缺少「${marker}」`); bad++ }
  }
}
const forbidAll = (label, html, markers) => {
  for (const marker of markers) {
    if (html.includes(marker)) { console.log(`✗ FAIL ${label}不应出现「${marker}」`); bad++ }
  }
}
const count = (html, re) => (html.match(re) || []).length
const render = (props) => renderToString(React.createElement(mainComp, props))

const OV = FIX['/api/bili-fenshen/overview']
const ACT = FIX['/api/bili-fenshen/activity']
const CFG = FIX['/api/bili-fenshen/config']
const DATA = { ov: OV, act: ACT, persona: FIX['/api/bili-fenshen/persona'] }
const PP = {
  ...DATA,
  personaPage: {
    persona: FIX['/api/bili-fenshen/persona'],
    preview: FIX['/api/bili-fenshen/persona/preview'],
    checkup: FIX['/api/bili-fenshen/persona/checkup'],
    history: FIX['/api/bili-fenshen/persona/history'],
  },
}

/* ═════════ 0. 页面壳：3 页签 + 唯一主操作 ═════════ */
const shell = check('ConsolePage（v5 · 今日 · 页面壳）', () => render({ initialData: DATA }))
expectAll('页签', shell, ['data-tab="today"', '>今日<', '>记录<', '>配置<'])
if (count(shell, /role="tab"/g) !== 3) { console.log(`✗ FAIL 一级页签应为 3 个，实际 ${count(shell, /role="tab"/g)}`); bad++ }
if (count(shell, /<h1/g) !== 1) { console.log(`✗ FAIL <h1> 数量应为 1（隐藏页标题），实际 ${count(shell, /<h1/g)}`); bad++ }
expectAll('吸顶栏', shell, ['bf-hd', 'bf-tabs', '跑一轮', 'bf-acct'])
// v4 的页头（标题 + intro + 工具条）不再出现
forbidAll('v4 页头已移除', shell, ['bf-page-title', 'bf-page-intro', 'bf-page-toolbar'])

/* ═════════ 1. 今日 · 空闲态 ═════════ */
const today = check('ConsolePage（v5 · 今日 · 空闲）', () => render({ initialData: DATA }))
expectAll('今日 · 骨架', today, [
  'data-block="overview-today"',
  '最近说的', '全部记录',
  '下一轮', '近 7 天', '上一轮', '人设',
  'bf-allclear',
])
expectAll('今日 · 配额上限', today, ['/ 5', '/ 10'])
// 数字格不能复用 .bf-num 类（那是步进控件，会把格子套成输入框外观）
if (/class="bf-num"/.test(today)) { console.log('✗ FAIL 数字格仍在用 bf-num 类（步进控件样式）'); bad++ }
else console.log('✓ 数字格已与步进控件解耦')
forbidAll('今日 · 空闲不出现运行条', today, ['bf-runbar', '它正在做什么'])
// 右栏近 7 天：有 trend 就必须画柱
if (Array.isArray(OV.presence?.trend) && OV.presence.trend.length && !today.includes('bf-spark')) {
  console.log('✗ FAIL 有 trend 却没画近 7 天柱状图'); bad++
}
// 「今天还没说话」旁边那条历史记录必须写明是「上一次说的」，不能看起来自相矛盾
if (today.includes('今天还没说过话')) expectAll('今日 · 历史记录标注', today, ['上一次说的'])

/* ⭐ 空数据态不得给出「故障」结论：首帧未到 ≠ CLI 没探测到、≠ 未登录 */
const empty = check('ConsolePage（v5 · 今日 · 空数据）', () => render({ initialData: { ov: {} } }))
forbidAll('空数据不误报', empty, ['找不到 dsh CLI', '未找到'])
expectAll('空数据占位', empty, ['正在连接…'])
const noInit = check('ConsolePage（v5 · 首屏 · 无 initialData）', () => render({}))
forbidAll('首屏不误报', noInit, ['找不到 dsh CLI'])
expectAll('首屏占位', noInit, ['正在连接…'])

/* ═════════ 2. 今日 · 运行中 ═════════ */
const running = check('ConsolePage（v5 · 今日 · 运行中）', () => render({ initialData: { ...DATA, ov: RUNNING_OVERVIEW }, live: RUNNING_LIVE }))
expectAll('今日 · 运行中', running, ['bf-runbar', '运行中', '收起实时', '中止', '它正在做什么'])
if (!/bf-live-clock/.test(running)) { console.log('✗ FAIL 运行条缺秒表'); bad++ }
// 秒表超过一小时必须是 h:mm:ss，不能是 534:21
if (/\d{3,}:\d{2}"/.test(running)) { console.log('✗ FAIL 秒表格式：超过一小时应显示 h:mm:ss'); bad++ }

/* ═════════ 3. 今日 · 压审熔断 ═════════ */
const tripped = check('ConsolePage（v5 · 今日 · 压审熔断）', () => render({
  initialData: { ...DATA, ov: { ...OV, shadowban: { checked: 5, visible: 3, invisible: 2, todayInvisible: 2, tripped: true, items: [] } } },
}))
expectAll('今日 · 压审', tripped, ['bf-alert', '疑似压审', '我已确认，恢复值班'])
const shadowWarn = check('ConsolePage（v5 · 今日 · 有不可见未熔断）', () => render({
  initialData: { ...DATA, ov: { ...OV, shadowban: { checked: 4, visible: 3, invisible: 1, todayInvisible: 1, tripped: false, items: [] } } },
}))
forbidAll('未熔断不写已暂停', shadowWarn, ['自动值班已暂停'])

/* ⭐ W7-2：发言门控「观察中 ≠ 在拦截」——四态各断一次 */
const gateObserve = check('ConsolePage（v5 · 今日 · 发言门控·观察档）', () => render({ initialData: DATA }))
expectAll('门控（观察档）', gateObserve, ['data-block="overview-speak-gate"', '发言门控', '观察中', '不拦', '建议本轮最多'])
forbidAll('门控（观察档）不冒充强制', gateObserve, ['本轮评论上限压到'])
const gateEnforce = check('ConsolePage（v5 · 今日 · 发言门控·强制档）', () => render({ initialData: { ...DATA, ov: ENFORCE_GATE_OVERVIEW } }))
expectAll('门控（强制档）', gateEnforce, ['发言门控', '强制'])
forbidAll('门控（强制档）不写观察中', gateEnforce, ['观察中 · 不拦'])
const gateForced = check('ConsolePage（v5 · 今日 · 发言门控·放行）', () => render({ initialData: { ...DATA, ov: FORCED_GATE_OVERVIEW } }))
expectAll('门控（放行）', gateForced, ['放行', '仍占配额'])
const gateNone = check('ConsolePage（v5 · 今日 · 发言门控·暂无）', () => render({ initialData: { ...DATA, ov: NO_SPEAK_GATE_OVERVIEW } }))
expectAll('门控（暂无）', gateNone, ['data-block="overview-speak-gate"', '暂无数据'])
const gatePartial = check('ConsolePage（v5 · 今日 · 发言门控·字段缺失）', () => render({ initialData: { ...DATA, ov: PARTIAL_GATE_OVERVIEW } }))
forbidAll('门控（字段缺失）不渲染 undefined', gatePartial, ['undefined', 'NaN'])

/* ═════════ 4. 记录 ═════════ */
const records = check('ConsolePage（v5 · 记录 · 动态）', () => render({ initialTab: 'records', initialView: 'feed', initialData: { act: ACT } }))
expectAll('记录 · 动态', records, [
  'bf-seg', '动态', '报告',
  'bf-chips', '全部', '看过', '评论', '接话', '收到回复', '点赞', '动态',
  '本轮报告', '折1万次', '跳过 1 条',
  'bf-stages', '被回复', '已回',
])
if (count(records, /class="bf-chipbtn"/g) !== 7) { console.log(`✗ FAIL 筛选 chip 应为 7 个，实际 ${count(records, /class="bf-chipbtn"/g)}`); bad++ }
// 阶段轨显示人话时间，不准把 ISO 串甩到界面上（v5 修过）
if (/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(records)) { console.log('✗ FAIL 记录页出现了原始 ISO 时间戳'); bad++ }
// 技术口径（BV 号 / rpid）默认收在「详情」里
if (records.includes('评论 rpid ')) { console.log('✗ FAIL 技术口径默认不该展开'); bad++ }
// 默认只展开最近一轮（v5 修过的 forEach ASI 崩溃即在此页）
expectAll('记录 · 默认展开', records, ['data-open="true"'])
const recordsReports = check('ConsolePage（v5 · 记录 · 报告）', () => render({
  initialTab: 'records', initialView: 'reports',
  initialData: { reports: { list: FIX['/api/bili-fenshen/reports'], day: '2026-10-23', text: FIX['/api/bili-fenshen/report'].text } },
}))
expectAll('记录 · 报告', recordsReports, ['2026-10-23.md', '月度归档', 'headless-overlay.yml', 'bf-split'])
const recordsEmpty = check('ConsolePage（v5 · 记录 · 空）', () => render({ initialTab: 'records', initialData: { act: { days: [] } } }))
expectAll('记录 · 空态', recordsEmpty, ['还没有活动记录'])

/* ═════════ 5. 配置 · 人设 ═════════ */
const persona = check('ConsolePage（v5 · 配置 · 人设卡）', () => render({ initialTab: 'config', initialSub: 'persona', initialData: PP }))
expectAll('人设 · 页头', persona, ['data-block="persona-who"', '蓝色大肥鱼', '卡（生效）'])
expectAll('人设 · 子页签', persona, ['人设卡', '素材库', '质量'])
expectAll('人设 · 人设卡', persona, ['用哪张卡', '身份', '口吻'])
// 九段都是折叠小节（details），不是九块展开（v5 修过 active/debtKeys/p 三处 ReferenceError）
if (count(persona, /details class="bf-group"/g) < 9) { console.log(`✗ FAIL 人设卡应有 9 个折叠小节，实际 ${count(persona, /details class="bf-group"/g)}`); bad++ }
const personaQuality = check('ConsolePage（v5 · 配置 · 人设·质量）', () => render({ initialTab: 'config', initialSub: 'persona', initialPersonaTab: 'quality', initialData: PP }))
expectAll('人设 · 质量', personaQuality, ['data-block="persona-checkup"', 'data-block="persona-inject"', 'L0 六条', '欠账', '高级'])
// 未完成的「试写沙盒」不再露面
forbidAll('人设 · 未完成入口已撤出', personaQuality, ['试写沙盒'])
const personaMaterials = check('ConsolePage（v5 · 配置 · 人设·素材库）', () => render({
  initialTab: 'config', initialSub: 'persona', initialPersonaTab: 'materials',
  initialData: { ...PP, personaPage: { ...PP.personaPage, expression: FIX['/api/bili-fenshen/persona/expression'], lore: FIX['/api/bili-fenshen/persona/lore'], versions: FIX['/api/bili-fenshen/persona/versions'] } },
}))
expectAll('人设 · 素材库', personaMaterials, ['语料库', '见闻库'])

/* ═════════ 6. 配置 · 其余四组 ═════════ */
const cfg = check('ConsolePage（v5 · 配置 · 节奏）', () => render({ initialTab: 'config', initialSub: 'rhythm', initialData: { config: CFG } }))
expectAll('配置导航', cfg, ['值班节奏', '配额', '内容与禁令', '人设', '模型与环境', 'bf-cfgnav'])
expectAll('配置 · 节奏', cfg, ['自动值班', '排班方式', '星期'])
expectAll('配置 · 行式', cfg, ['bf-row', 'bf-row-main', 'bf-row-ctl'])
const cfgQuota = check('ConsolePage（v5 · 配置 · 配额）', () => render({ initialTab: 'config', initialSub: 'quota', initialData: { config: CFG } }))
expectAll('配置 · 配额', cfgQuota, ['每天挑中', '每天评论', '每轮主动接话'])
const cfgContent = check('ConsolePage（v5 · 配置 · 内容）', () => render({ initialTab: 'config', initialSub: 'content', initialData: { config: CFG } }))
expectAll('配置 · 内容', cfgContent, ['内容源', '指定 UP 主', '自动拉关注', '关键词', '不看清单', '禁令', '自生长与发言门控'])
// 渐进披露：折叠摘要里写「几条、是否全开」；默认收起时 5 个开关不占版面（details 未 open）
if (!/5 条默认禁令 · 全部启用/.test(cfgContent)) { console.log('✗ FAIL 禁令折叠摘要应写「5 条默认禁令 · 全部启用」'); bad++ }
if (/<details[^>]*class="bf-fold"[^>]*\bopen=""/.test(cfgContent) && cfgContent.includes('不透露隐私')) {
  console.log('✗ FAIL 禁令折叠默认应为收起（渐进披露）'); bad++
}
forbidAll('配置 · 内容不重复人设入口', cfgContent, ['aria-label="人设提示词"'])
const cfgEnv = check('ConsolePage（v5 · 配置 · 环境）', () => render({ initialTab: 'config', initialSub: 'env', initialData: { config: CFG } }))
expectAll('配置 · 环境', cfgEnv, ['dsh CLI', '安装自检', '数据位置', '家目录', '账本'])

/* ═════════ 7. settings.section 入口 ═════════ */
const settings = check('SettingsEntry 静态壳', () => renderToString(React.createElement(settingsComp)))
expectAll('设置页入口', settings, ['安装自检', '一键诊断', '打开控制台'])

/* ═════════ 8. 原生 confirm 清零 ═════════ */
{
  const n = code.split('\n').filter((l) => l.includes('window.confirm(')).length
  if (n !== 1) { console.log(`✗ FAIL client.js 仍有 ${n} 处 window.confirm(（只允许 askConfirm 兜底 1 处）`); bad++ }
  else console.log('✓ 原生 window.confirm 已清零（仅 askConfirm 兜底）')
}

/* ═════════ 8b. 样式统一守卫（2026-12-04 UI 反馈） ═════════
 * ① 弹窗底部按钮必须有样式：.bf-modal-actions 曾经一次都没定义，按钮贴在弹窗底边（登录 / 确认两个弹窗同病）。
 * ② 文字链接必须是一套：.bf-link 只允许一条基础规则，基础规则要带 inline-flex / 28px 高。 */
{
  // 只认「选择器独立成一条」的规则：`.bf-link{` 和 `,.bf-link{`，排除 `.bf-x .bf-link{`
  const cssRules = (sel) => (code.match(new RegExp('(?:^|,|\\s)' + sel.replace(/[.\-]/g, (c) => '\\' + c) + '\\{[^}]*\\}', 'g')) || [])
  const actions = cssRules('.bf-modal-actions')
  if (!actions.length) { console.log('✗ FAIL .bf-modal-actions 没有 CSS 规则（按钮会贴弹窗底边）'); bad++ }
  else if (!/justify-content:\s*flex-end/.test(actions[0])) { console.log('✗ FAIL .bf-modal-actions 应右对齐'); bad++ }
  else console.log('✓ 弹窗底部按钮有统一样式')
  const link = cssRules('.bf-link')
  if (link.length !== 1) { console.log(`✗ FAIL .bf-link 基础规则应只有 1 条，实际 ${link.length}（样式又开始分叉）`); bad++ }
  else if (!/inline-flex/.test(link[0]) || !/min-height:\s*28px/.test(link[0])) {
    console.log('✗ FAIL .bf-link 应为 inline-flex + 28px 高（点击区与对齐）'); bad++
  } else console.log('✓ 文字链接样式单一')
  // 文字链接上不许再写行内边距（位置交给外层容器类）
  if (/className: 'bf-link'[^)]*style: \{[^}]*\b(margin|padding)\b/.test(code)) {
    console.log('✗ FAIL 文字链接里又写了行内 margin/padding'); bad++
  }
  // 步进控件：中间数字必须可键入（readOnly 会让配置页只能点 −/+）
  if (/readOnly: true, 'aria-label': label \|\| '数值'/.test(code)) { console.log('✗ FAIL 步进控件又变成只读'); bad++ }
  else console.log('✓ 步进控件中间数字可键入')
}

/* ═════════ 9. W4-4 客户端请求复用：30s 内同 key 不重复打 + 页面隐藏暂停 ═════════ */
const bt = plugin.__bfTest
if (!bt || typeof bt.cachedGet !== 'function') {
  console.log('✗ FAIL client.js 未暴露 __bfTest.cachedGet'); bad++
} else {
  bt.resetGetCache()
  const c0 = fetchCount
  await bt.cachedGet('/persona')
  await bt.cachedGet('/persona')
  await bt.cachedGet('/persona/preview')
  await bt.cachedGet('/persona')
  const dupe = fetchCount - c0
  if (dupe !== 2) { console.log(`✗ FAIL 30s 复用：4 次调用应只打 2 次，实际 ${dupe}`); bad++ }
  else console.log('✓ 30s 复用：同一 key 4 次调用只打 2 次请求')

  bt.GET_CACHE.get('/persona').at = Date.now() - (bt.GET_TTL_MS + 1000)
  await bt.cachedGet('/persona')
  if (fetchCount - c0 !== 3) { console.log('✗ FAIL 30s 过期后应重打一次'); bad++ }
  else console.log('✓ 30s 过期后重打一次')

  bt.GET_CACHE.get('/persona').at = Date.now() - (bt.GET_TTL_MS + 1000)
  globalThis.document.hidden = true
  const hiddenBefore = fetchCount
  const stale = await bt.cachedGet('/persona')
  const nullish = await bt.cachedGet('/persona/lore')
  globalThis.document.hidden = false
  if (fetchCount !== hiddenBefore) { console.log('✗ FAIL 页面隐藏时不应发新请求'); bad++ }
  else if (!stale || stale.ok !== true) { console.log('✗ FAIL 页面隐藏且缓存过期时应复用旧值'); bad++ }
  else if (nullish !== null) { console.log('✗ FAIL 页面隐藏且无缓存时应返回 null'); bad++ }
  else console.log('✓ 页面隐藏：暂停请求、复用旧值、无缓存回 null')
}

console.log(bad === 0 ? 'RENDER SMOKE ALL GREEN' : `${bad} 项失败`)
process.exit(bad === 0 ? 0 : 1)
