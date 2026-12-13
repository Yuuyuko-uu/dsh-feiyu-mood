// ⭐ 0.9.7：「每天最多说几次」加一档「不限」。
//
// 用的是**独立字段** `injectUnlimited`，不动 `injectPerDay: 0 = 一次都不说` 的老语义 ——
// 已经填 0 当禁言的人，升级后不会被悄悄改成「不限」。
//
// ⚠ loadConfig 是**字段白名单**：漏加一行就会「设了保存不上、一刷新又变回来」，
//   所以这里专门有一条读回来的测试。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-mood-unlimited-'))
process.env.DSH_HOME = home
const { __测试: api } = await import('../lib/index.js')

const 源 = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')

test('默认是关的（升级的人行为不变）', () => {
  assert.equal(api.默认配置().injectUnlimited, false)
})

test('打开以后，读回来的配置里还在（loadConfig 白名单没漏）', () => {
  api.合并配置(api.默认配置(), { injectUnlimited: true })
  assert.equal(api.读配置().injectUnlimited, true, '存了但读不回来 = 白设')
})

test('关掉以后也能存住', () => {
  api.合并配置(api.读配置(), { injectUnlimited: false })
  assert.equal(api.读配置().injectUnlimited, false)
})

test('不是布尔的值不会被当成开', () => {
  api.合并配置(api.默认配置(), { injectUnlimited: 'yes' })
  assert.equal(api.读配置().injectUnlimited, false, '只认 true')
})

test('injectPerDay = 0 的老语义没变：仍然是「一次都不说」，不是「不限」', () => {
  const 新 = api.合并配置(api.默认配置(), { injectPerDay: 0 })
  assert.equal(新.injectPerDay, 0)
  assert.equal(新.injectUnlimited, false)
})

test('两处算上限的地方都认这个开关', () => {
  // 注入那段（text() 里）和 /state 那段，各一处
  const 命中 = 源.match(/cfg\.injectUnlimited === true/g) || []
  assert.ok(命中.length >= 2, '应该有两处：注入时算额度 + /state 算 cap，实际 ' + 命中.length)
})

test('/state 里「不限」时 cap 给 null（不是 Infinity —— JSON 会把它变成 null）', () => {
  assert.ok(
    源.includes('cap: 不限 ? null : 每天上限'),
    '/state 的 injectQuota.cap 要显式给 null',
  )
  assert.ok(
    源.includes('const 不限 = cfg.injectUnlimited === true'),
    '/state 里要先算出「不限」这个变量',
  )
})
