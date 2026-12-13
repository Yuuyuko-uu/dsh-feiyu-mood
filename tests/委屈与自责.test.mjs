// issue #21：新增两根情绪维度 —— 委屈（wronged）、自责（guilt）。
//
// 这里锁三件事：判定能解析、衰减速度和别人不一样、旧存档读进来是 0 不炸。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'feiyu-newdims-'))
process.env.DSH_HOME = home
const { __测试: api } = await import('../lib/index.js')
after(() => rmSync(home, { recursive: true, force: true }))

const 起 = Date.parse('2026-12-13T00:00:00Z')
const 判定 = (dims, extra = {}) => JSON.stringify({
  moodDelta: -2, subject: 'self', dims, reason: '这轮心里堵了一下', confidence: 80, ...extra,
})

test('判定里写的委屈 / 自责能解析出来', () => {
  const d = api.parseDelta(判定({ wronged: 4, guilt: -3 }), '她')
  assert.equal(d.dims.wronged, 4)
  assert.equal(d.dims.guilt, -3)
})

test('幅度照样夹在 ±10', () => {
  const d = api.parseDelta(判定({ wronged: 99, guilt: -99 }), '她')
  assert.equal(d.dims.wronged, 10)
  assert.equal(d.dims.guilt, -10)
})

test('衰减速度：生气 < 委屈 < 心疼/难过，自责最慢', () => {
  const mk = () => api.normState({
    mood: 60,
    dims: { angry: 100, wronged: 100, heartache: 100, sad: 100, guilt: 100 },
    lastDecayAt: 起,
    lastNotedMood: 60,
  })
  // 走 90 分钟 = 默认那档正好一个半衰
  const s = api.decay(mk(), 60, 起 + 90 * 60000, 12)
  assert.ok(s.dims.angry < s.dims.wronged, `生气该比委屈散得快：${s.dims.angry} vs ${s.dims.wronged}`)
  assert.ok(s.dims.wronged < s.dims.heartache, `委屈该比心疼散得快：${s.dims.wronged} vs ${s.dims.heartache}`)
  assert.ok(Math.abs(s.dims.heartache - s.dims.sad) < 1e-9, '心疼和难过都是默认 90 分钟那档')
  assert.ok(s.dims.guilt > s.dims.sad, `自责该比难过散得慢：${s.dims.guilt} vs ${s.dims.sad}`)
  assert.ok(Math.abs(s.dims.heartache - 50) < 1e-6, '默认档 90 分钟应该正好剩一半')
})

test('applyDelta 能把委屈 / 自责加到状态上', () => {
  const s = api.normState({ mood: 70, dims: {}, lastNotedMood: 70 })
  const delta = api.parseDelta(判定({ wronged: 5, guilt: 3 }), '她')
  api.applyDelta(s, delta, 0, false)
  assert.ok(s.dims.wronged >= 5, '委屈没加上：' + s.dims.wronged)
  assert.ok(s.dims.guilt >= 3, '自责没加上：' + s.dims.guilt)
})

test('旧存档里没有这两根 → 读出来是 0，不炸', () => {
  const s = api.normState({ mood: 70, dims: { happy: 3, angry: 2 }, lastNotedMood: 70 })
  assert.equal(s.dims.wronged, 0)
  assert.equal(s.dims.guilt, 0)
  assert.equal(s.dims.happy, 3)
})
