/**
 * 文档漂移守卫（2026-12-03，采纳 12-02 审查建议 #4；2026-12-07 随文档改版更新）。
 *
 * 同一个事实在仓库里写过多个版本（工具数 29 / 32 / 34 / 35，控制台 7 页 / 5 页 / 3 页）。
 * 这里把「代码里数出来的数」和「文档里写的数」放在同一个断言里：漂移当天 `npm test` 就红。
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
const toolsDoc = read(join(REPO, 'docs', 'TOOLS.md'))
const clientSrc = read(join(PLUGIN, 'client.js'))

/** client.js 里 TABS = [ ['today','今日'], ... ] 的条目数（一级页签数） */
function tabCount() {
  const m = clientSrc.match(/const TABS = \[([\s\S]*?)\n    \]/)
  assert.ok(m, 'client.js 里找不到 TABS 常量（结构变了要同步更新本用例）')
  return (m[1].match(/^\s*\['[a-z]+',\s*'/gm) || []).length
}

test('文档工具数 = mcp_server.py 里的 @_gated_tool 数', () => {
  assert.ok(gatedToolCount > 0, '一个 @_gated_tool 都没数到')
  const n = String(gatedToolCount)
  const spots = [
    ['根 README 数据层', rootReadme, /以 FastMCP 注册 (\d+) 个 MCP 工具/],
    ['根 README 目录树', rootReadme, /MCP 数据层：(\d+) 个工具/],
    ['插件 README 首段', pluginReadme, /（(\d+) 个工具）/],
    ['工具参考首段', toolsDoc, /注册 (\d+) 个工具/],
  ]
  for (const [where, text, re] of spots) {
    const m = text.match(re)
    assert.ok(m, `${where}：找不到数字`)
    assert.equal(m[1], n, `${where}：文档写 ${m[1]}，代码实际 ${n}`)
  }
})

test('文档页数 = client.js 的 TABS 条目数', () => {
  const n = String(tabCount())
  const spots = [
    ['根 README', rootReadme],
    ['插件 README', pluginReadme],
  ]
  for (const [where, text] of spots) {
    const m = text.match(/控制台 (\d+) 页/)
    assert.ok(m, `${where}：找不到页数`)
    assert.equal(m[1], n, `${where}：文档写 ${m[1]} 页，TABS 实际 ${n} 个`)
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

test('面向读者的主文档不使用 emoji', () => {
  const files = [
    ['README.md', rootReadme],
    ['dsh-plugin/README.md', pluginReadme],
    ['docs/TOOLS.md', toolsDoc],
    ['docs/INSTALL.md', read(join(REPO, 'docs', 'INSTALL.md'))],
    ['CONTRIBUTING.md', read(join(REPO, 'CONTRIBUTING.md'))],
    ['SECURITY.md', read(join(REPO, 'SECURITY.md'))],
  ]
  for (const [name, text] of files) {
    const found = text.match(/\p{Extended_Pictographic}/gu)
    assert.equal(found, null, `${name} 出现 emoji：${found?.join(' ')}`)
  }
})
