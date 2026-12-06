/**
 * 文档漂移守卫（2026-12-03，采纳 12-02 审查建议 #4）。
 *
 * 同一个事实在仓库里写过四个版本（工具数 29 / 32 / 34 / 35，控制台 7 页 / 5 页），
 * 11-18 与 12-02 两次审计都在花时间把它对齐。这里把「代码里数出来的数」和「README 里写的数」
 * 放在同一个断言里：漂移当天 `npm test` 就红，而不是攒三个月再靠人眼发现。
 *
 * 纯 Node、零依赖、不出网，读文件即断言。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const REPO = resolve(PLUGIN, '..')
const read = (p) => readFileSync(p, 'utf8')

const gatedToolCount = (read(join(REPO, 'mcp_server.py')).match(/@_gated_tool\b/g) || []).length
const rootReadme = read(join(REPO, 'README.md'))
const pluginReadme = read(join(PLUGIN, 'README.md'))
const clientSrc = read(join(PLUGIN, 'client.js'))

/** client.js 里 TABS = [ ['overview','概览'], ... ] 的条目数（一级页签数） */
function tabCount() {
  const m = clientSrc.match(/const TABS = \[([\s\S]*?)\n    \]/)
  assert.ok(m, 'client.js 里找不到 TABS 常量（结构变了要同步更新本用例）')
  return (m[1].match(/^\s*\['[a-z]+',\s*'/gm) || []).length
}

test('README 工具数 = mcp_server.py 里的 @_gated_tool 数', () => {
  assert.ok(gatedToolCount > 0, '一个 @_gated_tool 都没数到')
  const n = String(gatedToolCount)
  const spots = [
    ['根 README 徽章', /tools-(\d+)-/],
    ['根 README 首行加粗', /<b>(\d+) 个 MCP 工具/],
    ['根 README 全览标题', /^## 🧰 (\d+) 个工具全览/m],
    ['根 README 全览引用', /\[(\d+) 个工具全览\]/],
    ['根 README 功能条', /(\d+) 个工具全部基于/],
    ['根 README 插件节', /把上面 (\d+) 个工具挂载给/],
    ['根 README 目录树注释', /MCP Server 主文件（(\d+) 个工具/],
    ['根 README 架构图', /FastMCP · (\d+) tools/],
    ['插件 README 首行', /README\.md\)（(\d+) 个工具）/],
  ]
  for (const [where, re] of spots) {
    const m = rootReadme.match(re) || pluginReadme.match(re)
    assert.ok(m, `${where}：找不到数字`)
    assert.equal(m[1], n, `${where}：README 写 ${m[1]}，代码实际 ${n}`)
  }
})

test('README 页数 = client.js 的 TABS 条目数', () => {
  const n = String(tabCount())
  const spots = [
    ['根 README 插件节', /做成 \*\*(\d+) 页\*\*/],
    ['插件 README 文件表', /DSH 原生风格 \*\*(\d+) 页\*\*/],
  ]
  for (const [where, re] of spots) {
    const m = rootReadme.match(re) || pluginReadme.match(re)
    assert.ok(m, `${where}：找不到页数`)
    assert.equal(m[1], n, `${where}：README 写 ${m[1]} 页，TABS 实际 ${n} 个`)
  }
})

test('TABS 的 id 与页面标题表一致（少一个页面壳就渲染不出标题）', () => {
  const m = clientSrc.match(/const TABS = \[([\s\S]*?)\n    \]/)
  const ids = [...m[1].matchAll(/\['([a-z]+)',\s*'/g)].map((x) => x[1])
  assert.ok(ids.length >= 1)
  for (const id of ids) {
    assert.ok(new RegExp(`PAGE_TITLE\\s*=\\s*\\{[^}]*\\b${id}:`).test(clientSrc), `PAGE_TITLE 缺 ${id}`)
  }
})
