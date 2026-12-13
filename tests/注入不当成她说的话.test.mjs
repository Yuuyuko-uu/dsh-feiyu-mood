// issue #22：别的插件注入的上下文被当成「她这轮说的话」，心情被每轮的警告拖垮。
//
// 只认：没 source 或 kind=user（她本人）、已知的网桥（qq / fishbuddy）、自主搭话、外部触发。
// 其余未知来源一律跳过。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'feiyu-inject-'))
process.env.DSH_HOME = home
const { __测试: api } = await import('../lib/index.js')
after(() => rmSync(home, { recursive: true, force: true }))

const 会话 = (...条) => ({
  snapshotEvents: () => 条.map(([type, text, kind]) => ({
    type,
    payload: kind === undefined ? { text } : { text, source: { kind } },
  })),
})

test('她本人在说话（没有 source）→ 照判', () => {
  const r = api.lastUserTurnOf(会话(['user/message', '今天好累啊']), '她')
  assert.equal(r.text, '今天好累啊')
  assert.equal(r.sourceKind, 'user')
})

test('source.kind = user → 照判', () => {
  const r = api.lastUserTurnOf(会话(['user/message', '在吗', 'user']), '她')
  assert.equal(r.text, '在吗')
})

test('别的插件注入的上下文（未知来源）→ 跳过，不判心情', () => {
  const r = api.lastUserTurnOf(会话(['user/message', '这一轮没有按要求写 //Plan，请重试', 'dsh-ops']), '她')
  assert.equal(r, null, '注入被当成她说话了')
})

test('注入夹在本人的话后面：判情的还是本人那句', () => {
  const s = 会话(
    ['user/message', '我今天想吃火锅', 'user'],
    ['user/message', '这一轮没有按要求写 //Plan，请重试', 'dsh-ops'],
  )
  const r = api.lastUserTurnOf(s, '她')
  assert.equal(r.text, '我今天想吃火锅', '应该跳过注入，回到她本人那句')
})

test('QQ 桥照旧算她在说话（不能把 #11 修回去）', () => {
  const r = api.lastUserTurnOf(会话(['user/message', '宝宝我睡了', 'qq']), '她')
  assert.equal(r.text, '宝宝我睡了')
  assert.equal(r.sourceKind, 'user')
})

test('宿主自己的注入（runtime-context / time-context）仍然跳过', () => {
  assert.equal(api.lastUserTurnOf(会话(['user/message', '现在 23:10', 'time-context']), '她'), null)
  assert.equal(api.lastUserTurnOf(会话(['user/message', '当前工作目录：D:\\x', 'runtime-context']), '她'), null)
})
