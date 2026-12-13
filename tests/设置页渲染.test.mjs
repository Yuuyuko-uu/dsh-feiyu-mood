// ⭐ 0.9.7：设置页（client.js）的渲染冒烟。
//
// client.js 是浏览器脚本（window.__ModuleLoader__.load），不能直接 import，
// 所以这里搭一套最小的 window/document + 假 React，把 Panel **真跑一遍**。
// 它抓过一个真 bug：`injectQuota.left` 是 null（不限）时，Number(null)=0 会让界面显示「还剩 0 次」。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-mood-render-'))
process.env.DSH_HOME = home

const 源 = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

// ---- 假 React / DOM ---------------------------------------------------------
let 序列 = []
let 索引 = 0
const 假React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    const i = 索引++
    const v = i < 序列.length ? 序列[i] : (typeof init === 'function' ? init() : init)
    return [v, () => {}]
  },
  useRef: (v) => ({ current: v }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useEffect: () => {},
}

let 模块 = null
const 假window = {
  __ModuleLoader__: { load: (o) => { 模块 = o.factory((n) => (n === 'react' ? 假React : {})) } },
  addEventListener() {}, removeEventListener() {},
}
const 假document = {
  hidden: false,
  addEventListener() {}, removeEventListener() {},
  head: { appendChild() {} },
  createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  querySelector: () => null,
}

// 跑一遍 client.js（它自己会调 window.__ModuleLoader__.load）
new Function('window', 'document', 'fetch', 'setInterval', 'clearInterval', 'setTimeout', 源)(
  假window, 假document, async () => ({ json: async () => ({}) }), () => 0, () => {}, () => 0,
)
assert.ok(模块, 'client.js 没注册模块')

let 工厂 = null
模块.apply({
  get: (n) => (n === 'slots' ? { inject: (名, fn) => fn(), register: (m, f) => { 工厂 = f; return () => {} } } : undefined),
  effect: (fn) => fn(),
})
assert.ok(工厂, '没注册设置页')

const 假配置 = {
  模式: 'session',
  slots: [
    { id: 'a', label: '这份叫大肥鱼', selfName: '大肥鱼', ownerName: '小鱼', 工作区: '', sessions: ['s1'] },
    { id: 'b', label: '', selfName: '', ownerName: '', 工作区: '', sessions: ['s2'] },
  ],
  selfName: '伙伴', ownerName: '用户', selfAliases: '', ownerAliases: '', selfPronoun: '我',
  judgeProvider: '', judgeModel: '', moodBase: 70, moodFloor: 0, decayHalfHours: 12,
  injectMode: 'event', injectConfidence: 60, sigMood: 3, sigDim: 5,
  injectPerDay: 6, injectUnlimited: false, autoJudge: true,
}
const 假状态 = {
  ok: true, key: 'a', label: '这份叫大肥鱼', name: '大肥鱼', ownerName: '小鱼',
  mood: 66, moodLabel: '开心', emoji: '🙂', dims: [], lastReason: 'x', lastConfidence: 88,
  injectMode: 'event', injectConfidence: 60, injectPerDay: 6, saidToday: 3,
  injectQuota: { said: 3, cap: 6, left: 3 }, minor: false, injectable: true,
  injectPreview: { state: 'said', text: '（上次说的话）' },
  timeline: [
    { at: 1, mood: 60, delta: 0, conf: 30, subject: 'none', raw: 0 },
    { at: 2, mood: 61, delta: 1, conf: 65, subject: 'other', raw: 2 },
    { at: 3, mood: 62, delta: 1, conf: 90, subject: 'owner', raw: 4 },
  ],
}

function 渲染(页, st覆盖 = {}) {
  序列 = [假配置, { ...假状态, ...st覆盖 }, [], [], '', [], '', '', 页, null, '']
  索引 = 0
  return 工厂().type()      // h(Panel) → 真跑 Panel()
}

function 摊平(节点, 出 = []) {
  if (节点 == null) return 出
  if (typeof 节点 === 'string' || typeof 节点 === 'number') { 出.push(String(节点)); return 出 }
  if (Array.isArray(节点)) { for (const x of 节点) 摊平(x, 出); return 出 }
  if (typeof 节点 === 'object') {
    const p = 节点.props || {}
    for (const k of ['placeholder', 'title']) if (typeof p[k] === 'string') 出.push(p[k])
    for (const c of 节点.children || []) 摊平(c, 出)
  }
  return 出
}
const 全 = (页, st) => 摊平(渲染(页, st)).join(' ｜ ')

test('绑定页：备注名改成「只给自己看」，旧的「这份叫什么」不再出现', () => {
  const t = 全('bind')
  assert.ok(t.includes('备注名（只给自己看）'), '缺新的 placeholder')
  assert.ok(!t.includes('这份叫什么（只是用来区分，不是称呼）'), '旧文案还在')
})

test('绑定页：每份都能填自己的 selfName / ownerName', () => {
  const t = 全('bind')
  assert.ok(t.includes('这一份的 TA 叫什么'), '缺 selfName 那一行')
  assert.ok(t.includes('这一份的 TA 怎么称呼你'), '缺 ownerName 那一行')
  assert.ok(t.includes('留空 = 跟随全局（现在：伙伴）'), '缺「跟随全局」的提示')
})

test('判断页：每天上限带「已说 / 还剩」和「不限」', () => {
  const t = 全('judge')
  assert.ok(t.includes('每天最多说几次（今天已说 3 次，还剩 3 次）'), t.slice(0, 200))
  assert.ok(t.includes('不限'), '缺「不限」勾选框')
})

test('判断页：三个分布都在', () => {
  const t = 全('judge')
  assert.ok(t.includes('最近 3 次判定的可信度'), '缺可信度分布')
  assert.ok(t.includes('判定给的原始涨跌'), '缺原始涨跌分布')
  assert.ok(t.includes('情绪主角：TA'), '缺主角分布')
  assert.ok(t.includes('一半以上是别人的事'), '缺「闲聊占多数」的说明')
})

test('判断页：没有判定记录时不炸，给一句话', () => {
  assert.ok(全('judge', { timeline: [] }).includes('还没有判定记录。'))
})

test('不限时：只显示「已说」，不显示「还剩 0 次」（null 的坑）', () => {
  const t = 全('judge', { saidToday: 12, injectQuota: { said: 12, cap: null, left: null } })
  assert.ok(t.includes('今天已说 12 次'), '缺「已说」')
  assert.ok(!t.includes('还剩'), 'left 是 null 时不该显示「还剩」')
})

test('四个页签都能渲染，不抛错', () => {
  for (const 页 of ['mood', 'bind', 'judge', 'charm']) {
    assert.doesNotThrow(() => 渲染(页), 页 + ' 页渲染抛错')
  }
})
