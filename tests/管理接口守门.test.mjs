// ⭐ 1.0.0：DSH 0.4 把 connection.requestRejection(req) 换成了 connection.admit(req)。
//   心情的设置接口以前只认旧方法 —— 在 0.4 上那个方法不存在，这道门等于没有：
//   从局域网 / 反代打开设置页，外来的请求也能读写心情配置。
//   现在两个方法都认：哪个在用哪个；宿主拒绝就原样把 401 / 403 / 503 顶回去，放行才进 handler。
//
// 跑法：node --test tests/管理接口守门.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const 家 = fs.mkdtempSync(path.join(os.tmpdir(), 'mood-gate-'))
process.env.DSH_HOME = 家
const { apply } = await import('../lib/index.js')

const 原SetInterval = globalThis.setInterval
function 起插件(connection) {
  const 路由 = new Map()
  const 原配置 = fs.existsSync(path.join(家, 'feiyu-mood', 'config.json'))
    ? fs.readFileSync(path.join(家, 'feiyu-mood', 'config.json'), 'utf8')
    : null
  const ctx = {
    agents: { list: () => [], roots: () => [] },
    effect(fn) { const off = fn(); return typeof off === 'function' ? off : undefined },
    on: () => () => {},
    get: (n) => (n === 'connection' ? connection : undefined),
    webServer: { register(route) { 路由.set(route.path, route.handler); return () => {} } },
    llm: { async *stream() { yield { type: 'text-delta', text: '{}' } } },
  }
  globalThis.setInterval = () => ({ unref() {} })
  try { apply(ctx) } finally { globalThis.setInterval = 原SetInterval }
  if (原配置 === null) fs.rmSync(path.join(家, 'feiyu-mood'), { recursive: true, force: true })
  else fs.writeFileSync(path.join(家, 'feiyu-mood', 'config.json'), 原配置)
  return 路由
}

async function 请求(路由, 路径, { method = 'GET', body } = {}) {
  const req = body === undefined
    ? Readable.from([])
    : Readable.from([JSON.stringify(body)])
  req.url = 路径
  req.method = method
  req.headers = { origin: 'http://192.168.5.13:3080', host: '192.168.5.13:3080' }
  let 状态, 原文
  await 路由.get(路径.split('?')[0])(req, {
    writeHead(code) { 状态 = code },
    end(raw) { 原文 = String(raw == null ? '' : raw) },
  })
  let 体 = null
  try { 体 = JSON.parse(原文) } catch { /* 非 JSON */ }
  return { 状态, 体 }
}

const 要守的路由 = ['/dsh-feiyu-mood/config', '/dsh-feiyu-mood/state', '/dsh-feiyu-mood/reset']

test('DSH 0.4：admit 拒绝 403 → 每条管理路由都 403，而且没走到 handler', async () => {
  const 路由 = 起插件({ admit: () => ({ rejection: 403 }) })
  for (const p of 要守的路由) {
    const r = await 请求(路由, p, { method: p === '/dsh-feiyu-mood/state' ? 'GET' : 'POST', body: p === '/dsh-feiyu-mood/state' ? undefined : {} })
    assert.equal(r.状态, 403, p)
    assert.equal(r.体.error, 'management_forbidden', p)
  }
})

test('DSH 0.4：admit 拒绝 401 / 503 → 原样顶回去', async () => {
  for (const [rejection, error] of [[401, 'authentication_required'], [503, 'authentication_unavailable']]) {
    const 路由 = 起插件({ admit: () => ({ rejection }) })
    const r = await 请求(路由, '/dsh-feiyu-mood/config', { method: 'POST', body: { autoJudge: false } })
    assert.equal(r.状态, rejection, String(rejection))
    assert.equal(r.体.error, error, String(rejection))
  }
})

test('DSH 0.4：admit 放行（回 peer）→ 正常进 handler', async () => {
  const 路由 = 起插件({ admit: () => ({ peer: {} }) })
  const r = await 请求(路由, '/dsh-feiyu-mood/state')
  assert.equal(r.状态, 200)
  assert.equal(r.体.ok, true)
})

test('DSH 0.3 及以前：requestRejection 照旧有效', async () => {
  const 拒 = 起插件({ requestRejection: () => 403 })
  const r1 = await 请求(拒, '/dsh-feiyu-mood/config', { method: 'POST', body: {} })
  assert.equal(r1.状态, 403)
  assert.equal(r1.体.error, 'management_forbidden')

  const 放 = 起插件({ requestRejection: () => undefined })
  const r2 = await 请求(放, '/dsh-feiyu-mood/state')
  assert.equal(r2.状态, 200)
})

test('两个方法都在时优先用旧的 requestRejection（跟 0.3 行为一致）', async () => {
  let 用了哪个 = ''
  const 路由 = 起插件({
    requestRejection: () => { 用了哪个 = 'requestRejection'; return 403 },
    admit: () => { 用了哪个 = 'admit'; return { peer: {} } },
  })
  await 请求(路由, '/dsh-feiyu-mood/config', { method: 'POST', body: {} })
  assert.equal(用了哪个, 'requestRejection')
})
