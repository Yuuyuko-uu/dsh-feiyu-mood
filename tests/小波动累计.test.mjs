// ⭐ 0.9.7：小波动的累计 —— 反馈「装了两天它一句话没说」。
//
// 0.9.6 的累计只加 |moodDelta|，可是「显著」有两条路（mood≥sigMood **或** dim≥sigDim）。
// 判官按规则 2 对「吃了睡了报平安」这类常态轮次给 moodDelta=0 + calm/sweet +1~+2，
// subject=other/none 的轮次更是被 parseDelta 直接归零 —— 两种情况累计都加 0，
// 于是永远攒不动、永远 minor、一句不说。
//
// 现在按「离门槛的进度」累计（mood 和 dims 一起算），攒到 1 就抬成该说；
// 但闲聊轮次**不累计**（那是 0.9.5 故意加的，别替第三个人心酸）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-mood-acc-'))
process.env.DSH_HOME = home
const { __测试: api } = await import('../lib/index.js')

const cfg = api.默认配置()
const 造 = () => api.normState({}, cfg.moodBase, cfg.decayHalfHours)

// 判官输出的三种典型形状（照 判断系统() 的规则 1/2/3c）
const 常态 = { moodDelta: 0, subject: 'owner', dims: { calm: 2, sweet: 2 }, reason: '用户报了平安', confidence: 85 }
const 闲聊 = { moodDelta: 3, subject: 'none', dims: { happy: 2 }, reason: '聊别人的事', confidence: 85 }
const 心事 = { moodDelta: -2, subject: 'owner', dims: { heartache: 3 }, reason: '用户喊累', confidence: 85 }
const 大心事 = { moodDelta: -4, subject: 'owner', dims: { heartache: 6 }, reason: '真受委屈', confidence: 90 }

/** 走一轮：parseDelta → applyDelta → 累计进度（跟 turn-stopping 监听里同样的顺序） */
function 一轮(s, out) {
  const d = api.parseDelta(JSON.stringify(out), '用户')
  const 显著 = Math.abs(d.moodDelta) >= cfg.sigMood
    || Object.values(d.dims).some((v) => Math.abs(v) >= cfg.sigDim)
  api.applyDelta(s, d, cfg.moodFloor, !显著)
  const 累计 = api.累计进度(s, d, cfg, 显著)
  return { d, 显著, 累计 }
}

test('常态轮次：两条还不够，三条就该说（以前永远不够）', () => {
  const s = 造()
  一轮(s, 常态)
  一轮(s, 常态)
  assert.equal(s.minor, true, '两条只攒到 0.8，不该说')
  const 第三 = 一轮(s, 常态)
  assert.equal(s.minor, false, '三条攒到 1.2，该说了')
  assert.equal(第三.累计.够了, true)
  assert.ok(第三.累计.进度 >= 1)
})

test('常态轮次：进度按「离门槛差多少」算，不是绝对幅度', () => {
  const s = 造()
  // calm +2 / sigDim 5 = 0.4 进度
  const r = 一轮(s, 常态)
  assert.equal(r.显著, false)
  assert.ok(Math.abs(r.累计.加了 - 0.4) < 1e-9, '实际加了 ' + r.累计.加了)
})

test('闲聊轮次（subject=none/other）不累计', () => {
  for (const subject of ['none', 'other']) {
    const s = 造()
    for (let i = 0; i < 6; i++) 一轮(s, { ...闲聊, subject })
    assert.equal(s.minor, true, subject + '：闲聊轮次不该攒出注入')
    assert.equal(Number(s.sinceInject || 0), 0, subject + '：闲聊轮次一条都不该加')
  }
})

test('闲聊轮次不会把之前攒的进度冲掉', () => {
  const s = 造()
  一轮(s, 常态)                       // 0.4
  const 前 = s.sinceInject
  一轮(s, 闲聊)                       // 不累计
  assert.equal(s.sinceInject, 前, '闲聊不该动累计')
})

test('真的够格（显著）就不走累计，直接能说', () => {
  const s = 造()
  const r = 一轮(s, 大心事)
  assert.equal(r.显著, true)
  assert.equal(r.累计.加了, 0, '显著的不需要累计')
  assert.equal(s.minor, false)
})

test('日常档心事：两条就够（以前三条才够）', () => {
  const s = 造()
  一轮(s, 心事)                       // -2/3 = 0.67
  assert.equal(s.minor, true)
  一轮(s, 心事)                       // 1.33
  assert.equal(s.minor, false)
})

test('混着来：2 常态 + 1 心事 → 够（以前 0 条会说）', () => {
  const s = 造()
  一轮(s, 常态)   // 0.40
  一轮(s, 常态)   // 0.80
  一轮(s, 心事)   // +0.67 = 1.47
  assert.equal(s.minor, false, '这三条加起来该说了')
})

test('攒够之后清零由「真正注入」负责，累计本身不擅自清零', () => {
  const s = 造()
  一轮(s, 常态); 一轮(s, 常态); 一轮(s, 常态)
  assert.ok(s.sinceInject >= 1)
  assert.equal(s.minor, false)
  // 注入成功时 index.js 里会写 s.sinceInject = 0；这里只确认累计不自己清
})

test('注入之后清零，下一轮从 0 重新累计（不会一直挂在 1 以上）', () => {
  const s = 造()
  一轮(s, 常态); 一轮(s, 常态); 一轮(s, 常态)
  assert.ok(s.sinceInject >= 1)
  s.sinceInject = 0                   // 模拟 index.js 注入成功那行
  const r = 一轮(s, 常态)
  assert.ok(Math.abs(r.累计.加了 - 0.4) < 1e-9, '清零后应该只加了这一轮的 0.4')
  assert.equal(s.minor, true, '一条不够，应该回到「只记账」')
})

test('攒够之后来一条闲聊：进度还在，但这一条不往前推', () => {
  const s = 造()
  一轮(s, 常态); 一轮(s, 常态); 一轮(s, 常态)
  const 前 = s.sinceInject
  一轮(s, 闲聊)
  assert.equal(s.sinceInject, 前, '闲聊不该动累计')
})

test('sigMood / sigDim 被设成怪值也不炸（除零保护）', () => {
  const 怪 = { ...cfg, sigMood: 0, sigDim: 0 }
  const s = 造()
  const d = api.parseDelta(JSON.stringify(常态), '用户')
  const r = api.累计进度(s, d, 怪, false)
  assert.ok(Number.isFinite(r.进度), '进度不该是 NaN：' + r.进度)
})

test('老状态里 sinceInject 是绝对幅度（0~3+）也能接住', () => {
  const s = 造()
  s.sinceInject = 2.5                 // 老版本存的
  const d = api.parseDelta(JSON.stringify(常态), '用户')
  api.累计进度(s, d, cfg, false)
  assert.equal(s.minor, false, '2.5 已经超过 1，应该立刻够（只影响一次）')
})
