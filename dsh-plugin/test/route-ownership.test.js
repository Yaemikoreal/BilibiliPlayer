/**
 * 路由归属守卫（2026-12-03）：工厂（lib/api.js）拥有的路径，不得在 index.js 的 legacyHandle 里再有副本。
 *
 * 背景：`POST /run`、`GET /log` 曾在两处各有一份实现，返回形状还不同；dispatch 靠 `headersSent` 隐式决定
 * 谁来应答。ARCHITECTURE.md §5.2.6 把它标成「读代码最容易踩的坑」。这里用源码级断言钉住单一归属，
 * 不需要起宿主（index.js 在 import 时就固定 HOME 等路径，起宿主代价太高）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n') // 仓库里 LF/CRLF 混用，统一成 LF 再匹配
const indexSrc = read(join(PLUGIN, 'index.js'))
const apiSrc = read(join(PLUGIN, 'lib', 'api.js'))

/** index.js 里 FACTORY_PATHS = new Set([ ... ]) 的全部路径 */
const factoryPaths = () => {
  const m = /const FACTORY_PATHS = new Set\(\[([\s\S]*?)\]\)/.exec(indexSrc)
  assert.ok(m, 'index.js 里找不到 FACTORY_PATHS（结构变了要同步更新本用例）')
  return [...m[1].matchAll(/'(\/api\/bili-fenshen[^']*)'/g)].map((x) => x[1])
}

/** index.js 里 legacyHandle 函数体（从声明到同缩进的下一行 `      }` 结束） */
const legacyBody = () => {
  const start = indexSrc.indexOf('const legacyHandle = async (req, res, url) => {')
  assert.ok(start >= 0, 'index.js 里找不到 legacyHandle')
  const end = indexSrc.indexOf('\n      }\n', start)
  assert.ok(end > start, 'legacyHandle 的结束位置找不到')
  return indexSrc.slice(start, end)
}

/** lib/api.js 工厂实际处理的 `${PREFIX}/xxx` 路径 */
const apiPaths = () => [...apiSrc.matchAll(/path === `\$\{PREFIX\}([^`]+)`/g)].map((x) => '/api/bili-fenshen' + x[1])

test('工厂拥有的路径在 legacyHandle 里不得再有处理分支', () => {
  const factory = factoryPaths()
  assert.ok(factory.length >= 10, `FACTORY_PATHS 只解析到 ${factory.length} 条，解析可能失效`)
  const body = legacyBody()
  const offenders = []
  for (const p of factory) {
    const re = new RegExp(`path === '${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`)
    if (re.test(body)) offenders.push(p)
  }
  assert.deepEqual(offenders, [], `这些路径在工厂与 legacy 里都有实现：${offenders.join(', ')}`)
})

test('FACTORY_PATHS 里的每条路径，lib/api.js 都真的处理（或交给 SSE）', () => {
  const handled = new Set(apiPaths())
  const missing = factoryPaths().filter((p) => !handled.has(p))
  assert.deepEqual(missing, [], `FACTORY_PATHS 列了但工厂没实现：${missing.join(', ')}`)
})

test('新端点必须进 FACTORY_PATHS（否则会被 legacy 的 404 吃掉）', () => {
  const factory = new Set(factoryPaths())
  const missing = apiPaths().filter((p) => !factory.has(p))
  assert.deepEqual(missing, [], `工厂实现了但没进 FACTORY_PATHS：${missing.join(', ')}`)
})

test('人设端点（lib/persona-routes.js）全部进 ROUTE_PATHS，legacyHandle 里不再有人设端点副本', () => {
  assert.ok(indexSrc.includes('...PERSONA_ROUTE_PATHS,'), 'ROUTE_PATHS 必须展开 PERSONA_ROUTE_PATHS（否则 exact 路由不注册，人设页全 404）')
  assert.ok(indexSrc.includes('if (await personaRoutes.handle(req, res, url)) return'), 'legacyHandle 必须转交给 personaRoutes')
  const body = legacyBody()
  const dup = [...body.matchAll(/path === '(\/api\/bili-fenshen\/persona[^']*)'/g)].map((x) => x[1])
  assert.deepEqual(dup, [], `人设端点在 index.js 里还有副本：${dup.join(', ')}`)
})
