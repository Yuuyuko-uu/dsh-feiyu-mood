import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { after, afterEach, beforeEach, describe, test } from 'node:test'

// index.js captures DSH_HOME at import time. Never import it before this assignment.
const previousHome = process.env.DSH_HOME
const testHome = mkdtempSync(join(tmpdir(), 'dsh-feiyu-mood-all-'))
const storeDir = join(testHome, 'feiyu-mood')
const configPath = join(storeDir, 'config.json')
process.env.DSH_HOME = testHome

const activeHarnesses = new Set()
after(() => {
  for (const harness of activeHarnesses) harness.dispose()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  assert.equal(resolve(dirname(testHome)), resolve(tmpdir()))
  assert.match(basename(testHome), /^dsh-feiyu-mood-all-/)
  rmSync(testHome, { recursive: true, force: true })
})

const host = await import('../lib/index.js')
const api = host.__测试

const originalSlots = () => [
  { id: 'slot-a', label: '旧的第一份', sessions: ['session-manual-a'], 工作区: join(testHome, 'workspace-a') },
  { id: 'slot-b', label: '旧的第二份', sessions: ['session-manual-b'], 工作区: join(testHome, 'workspace-b') },
]

function seedConfig(patch = {}) {
  const config = {
    模式: 'all',
    allSlotId: 'slot-b',
    slots: originalSlots(),
    autoJudge: true,
    injectMode: 'event',
    judgeProvider: 'test-provider',
    judgeModel: 'test-model',
    ...patch,
  }
  writeFileSync(configPath, JSON.stringify(config), 'utf8')
  return config
}

function readSavedConfig() {
  return JSON.parse(readFileSync(configPath, 'utf8'))
}

function moodState(mood, reason) {
  const now = Date.now()
  return api.normState({
    mood,
    lastReason: reason,
    lastConfidence: 100,
    updatedAt: now,
    lastDecayAt: now,
    lastNotedMood: mood,
    dims: { happy: 22 },
    timeline: [{ at: now, mood, reason }],
  })
}

function seedStates() {
  const moods = {
    'slot-a': moodState(31, '第一份原有的记录'),
    'slot-b': moodState(87, '第二份原有的记录'),
  }
  api.存库({ version: 2, moods, lastActive: 'slot-a' })
  return structuredClone(moods)
}

function eventBus() {
  const listeners = new Map()
  return {
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(listener)
      return () => listeners.get(name)?.delete(listener)
    },
    emit(name, payload) {
      return [...(listeners.get(name) || [])].map((listener) => listener(payload))
    },
    count(name) { return listeners.get(name)?.size || 0 },
  }
}

function agent(id, parentId = null) {
  const bus = eventBus()
  const item = {
    id: id || 'agent-without-session',
    parentId,
    session: id ? {
      id,
      header: { id, ...(parentId ? { parentSession: parentId, origin: 'subagent', delegationDepth: 1 } : {}) },
      snapshotEvents: () => [],
    } : {},
    options: {},
    ctx: { on: bus.on },
    emit: bus.emit,
    count: bus.count,
    prompts: new Set(),
    promptRegistrations: 0,
  }
  item.ctx.systemPrompt = {
    context(entry) {
      item.promptRegistrations++
      item.prompts.add(entry)
      return () => item.prompts.delete(entry)
    },
  }
  return item
}

// Only the context surfaces used by apply() are simulated. Timers never run
// automatically, so a created-agent assertion cannot accidentally pass by polling.
function contextHarness(initialAgents = [], stream) {
  const agents = initialAgents.slice()
  const bus = eventBus()
  const routes = new Map()
  const intervals = new Set()
  const effects = []
  const llmCalls = []
  let disposed = false
  const harness = {
    agents, routes, intervals, llmCalls,
    emit: bus.emit,
    count: bus.count,
    poll() { for (const timer of [...intervals]) timer.callback() },
    async request(path, { method = 'GET', body } = {}) {
      const route = routes.get(new URL(path, 'http://test').pathname)
      assert.ok(route, `route registered: ${path}`)
      const req = new EventEmitter()
      Object.assign(req, { method, url: path, headers: {} })
      let status, response
      const res = {
        writeHead(code) { status = code },
        end(value) { response = String(value) },
      }
      const done = route.handler(req, res)
      if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
      req.emit('end')
      await done
      assert.equal(status, 200, response)
      return JSON.parse(response)
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const dispose of effects.reverse()) dispose()
      activeHarnesses.delete(harness)
    },
  }
  const ctx = {
    agents: { list: () => agents.slice() },
    on(name, listener) {
      const off = bus.on(name, listener)
      effects.push(off) // Cordis owns listener cleanup when its context is disposed.
      return off
    },
    effect(setup) {
      const dispose = setup()
      if (typeof dispose === 'function') effects.push(dispose)
      return dispose
    },
    interval(callback, milliseconds) {
      const timer = { callback, milliseconds }
      intervals.add(timer)
      return () => intervals.delete(timer)
    },
    extendFor(item) {
      return {
        systemPrompt: {
          context(entry) {
            item.promptRegistrations++
            item.prompts.add(entry)
            return () => item.prompts.delete(entry)
          },
        },
      }
    },
    systemPrompt: {
      context() { assert.fail('must not register an unscoped global prompt') },
    },
    webServer: {
      register(route) {
        assert.ok(!routes.has(route.path), `route registered once: ${route.path}`)
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    get: () => undefined,
    llm: {
      async *stream(input) {
        llmCalls.push(input)
        assert.ok(stream, 'no live or unexpected model request is allowed')
        yield* stream(input)
      },
    },
  }
  activeHarnesses.add(harness)
  host.apply(ctx)
  return harness
}

function assertMounted(item, expected = true) {
  const count = expected ? 1 : 0
  assert.equal(item.count('agent/inbox/inserted'), count, `${item.id}: inbox listeners`)
  assert.equal(item.count('agent/turn-stopping'), count, `${item.id}: turn listeners`)
  assert.equal(item.prompts.size, count, `${item.id}: prompt contexts`)
}

function deferred() {
  let resolvePromise
  const promise = new Promise((resolve) => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

beforeEach(() => {
  assert.equal(resolve(storeDir), resolve(testHome, 'feiyu-mood'))
  rmSync(storeDir, { recursive: true, force: true })
  mkdirSync(storeDir, { recursive: true })
  api.设第一份键(api.兜底键)
})

afterEach(() => {
  for (const harness of [...activeHarnesses]) harness.dispose()
})

describe('all sessions binding', { concurrency: false }, () => {
  test('unknown and unpersisted sessions resolve to the same stable selected slot', () => {
    const slots = host.规整份数(originalSlots(), '')
    const before = structuredClone(slots)
    for (const sid of ['never-saved', 'session-another-new-root', 'manual-a']) {
      assert.equal(host.取会话归属(slots, 'all', sid, 'slot-b')?.id, 'slot-b')
    }
    assert.equal(host.取会话归属(slots.toReversed(), 'all', 'another', 'slot-b')?.id, 'slot-b')
    assert.equal(host.取会话归属(slots, 'session', 'manual-a', 'slot-b')?.id, 'slot-a')
    assert.equal(host.取会话归属(slots, 'session', 'never-saved', 'slot-b'), undefined)
    for (const sid of ['', ' ', null, undefined]) {
      assert.equal(host.取会话归属(slots, 'all', sid, 'slot-b'), undefined)
    }
    assert.deepEqual(slots, before, 'automatic binding must not rewrite manual bindings')
    assert.equal(api.规整模式('all'), 'all')
    assert.equal(api.规整模式('workspace'), 'workspace')
    assert.equal(api.规整模式('unknown'), 'session')
  })

  test('legacy config and allSlotId survive saving and switching back to old modes', () => {
    const legacy = seedConfig({ 模式: 'workspace' })
    delete legacy.allSlotId
    writeFileSync(configPath, JSON.stringify(legacy), 'utf8')
    const config = api.读配置()
    const slots = structuredClone(config.slots)
    assert.equal(config.模式, 'workspace', 'old configs must not opt into all automatically')
    assert.equal(config.allSlotId, 'slot-a')
    api.合并配置(config, { mode: 'all', allSlotId: 'slot-b' })
    assert.equal(readSavedConfig().allSlotId, 'slot-b')
    assert.equal(api.读配置().模式, 'all')
    assert.deepEqual(api.读配置().slots, slots)
    for (const mode of ['session', 'workspace', 'all']) {
      api.合并配置(config, { 模式: mode })
      const reloaded = api.读配置()
      assert.equal(reloaded.模式, mode)
      assert.equal(reloaded.allSlotId, 'slot-b')
      assert.deepEqual(reloaded.slots, slots, 'sessions, workspace and stable ids survive each switch')
    }
  })

  test('invalid or deleted allSlotId falls back to a persisted existing slot', () => {
    seedConfig({ allSlotId: 'missing-slot' })
    const config = api.读配置()
    assert.equal(config.allSlotId, 'slot-a')
    api.合并配置(config, { allSlotId: 'slot-b' })
    api.合并配置(config, { slots: [originalSlots()[0]] })
    assert.equal(config.allSlotId, 'slot-a')
    assert.equal(readSavedConfig().allSlotId, 'slot-a')
    api.合并配置(config, { allSlotId: 'still-missing' })
    assert.equal(api.读配置().allSlotId, 'slot-a')
  })

  test('creating a root mounts immediately, excludes children and empty sessions, and disposes cleanly', () => {
    seedConfig()
    const harness = contextHarness()
    assert.equal(harness.count('agent/created'), 1)
    const root = agent('root-just-created')
    const child = agent('child-just-created', root.id)
    const noSession = agent('')
    harness.agents.push(root, child, noSession)
    harness.emit('agent/created', { agent: root, source: 'startup' })
    assertMounted(root)
    assertMounted(child, false)
    assertMounted(noSession, false)
    harness.emit('agent/created', { agent: child, source: 'startup' })
    harness.emit('agent/created', { agent: root, source: 'resume' })
    harness.poll()
    assertMounted(root)
    assert.equal(root.promptRegistrations, 1, 'repeated events and polling must not remount')
    assert.equal(harness.llmCalls.length, 0)
    harness.dispose()
    assertMounted(root, false)
    assert.equal(harness.count('agent/created'), 0)
    assert.equal(harness.routes.size, 0)
    assert.equal(harness.intervals.size, 0)
    harness.emit('agent/created', { agent: agent('after-dispose'), source: 'startup' })
    assertMounted(root, false)
    harness.dispose()
  })

  test('list-only hosts exclude child origins and depths but retain ordinary user forks', async () => {
    seedConfig()
    const root = agent('actual-root')
    const fork = agent('ordinary-fork')
    fork.parentId = root.id
    fork.session.header.parentSession = root.id
    const originChild = agent('origin-child')
    originChild.session.header.origin = 'subagent'
    const resumedChild = agent('resumed-child')
    resumedChild.session.header.delegationDepth = 2
    resumedChild.options.subagentDepth = 0
    const runtimeChild = agent('runtime-child')
    runtimeChild.options.subagentDepth = 1
    const children = [originChild, resumedChild, runtimeChild]
    const harness = contextHarness([root, fork, ...children])
    for (const item of [root, fork]) assertMounted(item)
    for (const item of children) {
      assertMounted(item, false)
      item.emit('agent/inbox/inserted', { message: { content: [{ type: 'text', text: 'child work' }], source: { kind: 'user' } } })
      item.emit('agent/turn-stopping', {})
    }
    assert.equal(harness.llmCalls.length, 0, 'excluded children must not consume judgment calls')
    const state = await harness.request('/dsh-feiyu-mood/state')
    const sessions = state.slots.find((slot) => slot.id === 'slot-b').sessions
    assert.ok(sessions.includes(fork.id))
    for (const item of children) assert.equal(sessions.includes(item.id), false)
  })

  test('session mode retains explicit manual child bindings for backwards compatibility', () => {
    seedConfig({ 模式: 'session', slots: [{ id: 'slot-a', label: 'manual', sessions: ['session-explicit-child'] }] })
    const child = agent('explicit-child', 'parent')
    contextHarness([child])
    assertMounted(child)
  })

  test('changing slot remounts once; session mode restores manual bindings and unmounts other roots', async () => {
    seedConfig()
    const manual = agent('manual-a')
    const unknown = agent('never-saved')
    const child = agent('child', manual.id)
    const harness = contextHarness([manual, unknown, child])
    assertMounted(manual)
    assertMounted(unknown)
    assertMounted(child, false)
    await harness.request('/dsh-feiyu-mood/config', { method: 'POST', body: { allSlotId: 'slot-a' } })
    assertMounted(manual)
    assertMounted(unknown)
    assert.equal(manual.promptRegistrations, 2)
    assert.equal(unknown.promptRegistrations, 2)
    harness.emit('agent/created', { agent: unknown, source: 'resume' })
    assert.equal(unknown.promptRegistrations, 2)
    await harness.request('/dsh-feiyu-mood/config', { method: 'POST', body: { mode: 'session' } })
    assertMounted(manual)
    assertMounted(unknown, false)
    assertMounted(child, false)
    const saved = (await harness.request('/dsh-feiyu-mood/config')).config
    assert.equal(saved.allSlotId, 'slot-a')
    assert.deepEqual(saved.slots.map((slot) => slot.sessions), [['session-manual-a'], ['session-manual-b']])
    await harness.request('/dsh-feiyu-mood/config', { method: 'POST', body: { mode: 'all' } })
    assertMounted(unknown)
    harness.agents.splice(harness.agents.indexOf(unknown), 1)
    harness.poll()
    assertMounted(unknown, false)
  })

  test('shared mode keeps multiple states separate and state/reset select the global slot over lastActive', async () => {
    seedConfig()
    const original = seedStates()
    const harness = contextHarness()
    const config = await harness.request('/dsh-feiyu-mood/config')
    assert.deepEqual(api.读库().moods, original, 'applying or reading config must not merge states')
    assert.equal(config.config.allSlotId, 'slot-b')
    const state = await harness.request('/dsh-feiyu-mood/state')
    assert.equal(state.key, 'slot-b')
    assert.equal(state.mood, 87)
    assert.equal(state.bound, true, 'all mode is bound even without any known session')
    assert.equal(state.allSessions, true)
    const unknown = await harness.request('/dsh-feiyu-mood/state?key=session-never-saved')
    assert.equal(unknown.key, 'slot-b')
    const explicit = await harness.request('/dsh-feiyu-mood/state?key=slot-a')
    assert.equal(explicit.key, 'slot-a', 'explicitly inspecting an old slot remains possible')
    assert.equal(explicit.mood, 31)
    assert.equal(api.读库().lastActive, 'slot-a')
    const reset = await harness.request('/dsh-feiyu-mood/reset', { method: 'POST', body: {} })
    assert.equal(reset.key, 'slot-b')
    const store = api.读库()
    assert.deepEqual(Object.keys(store.moods).sort(), ['slot-a', 'slot-b'])
    assert.equal(Math.round(store.moods['slot-a'].mood), 31)
    assert.equal(store.moods['slot-a'].lastReason, original['slot-a'].lastReason)
    assert.deepEqual(store.moods['slot-a'].timeline, original['slot-a'].timeline)
    assert.equal(store.moods['slot-b'].mood, 70)
    assert.equal(store.moods['slot-b'].timeline.length, 0)
  })

  test('after deleting the original first slot, default state/reset use the surviving slot in session mode', async () => {
    seedConfig({ 模式: 'session' })
    seedStates()
    const harness = contextHarness()
    await harness.request('/dsh-feiyu-mood/config', { method: 'POST', body: { slots: [originalSlots()[1]] } })
    const state = await harness.request('/dsh-feiyu-mood/state')
    assert.equal(state.key, 'slot-b', 'must not fall back to the first slot captured at startup')
    api.存库({ ...api.读库(), lastActive: 'slot-a' })
    const reset = await harness.request('/dsh-feiyu-mood/reset', { method: 'POST', body: {} })
    assert.equal(reset.key, 'slot-b')
    assert.equal(Math.round(api.读一份('slot-a').mood), 31, 'deleted slot history is preserved')
  })

  test('switching the global slot invalidates an already running judgment without touching either state', { timeout: 5000 }, async (t) => {
    seedConfig({ allSlotId: 'slot-a' })
    const original = seedStates()
    const started = deferred()
    const release = deferred()
    const finished = deferred()
    t.after(() => release.resolve())
    const root = agent('never-saved')
    const harness = contextHarness([root], async function* () {
      started.resolve()
      await release.promise
      yield { type: 'text-delta', text: JSON.stringify({ moodDelta: 9, confidence: 100, reason: '我听完心里亮了起来', dims: { happy: 10 } }) }
      finished.resolve()
    })
    root.emit('agent/inbox/inserted', { message: { content: [{ type: 'text', text: '今天有件开心的事' }], source: { kind: 'user' } } })
    root.emit('agent/turn-stopping', {})
    await started.promise
    assert.equal(harness.llmCalls.length, 1)
    await harness.request('/dsh-feiyu-mood/config', { method: 'POST', body: { allSlotId: 'slot-b' } })
    release.resolve()
    await finished.promise
    await new Promise((resolveTurn) => setImmediate(resolveTurn))
    assert.deepEqual(api.读库().moods, original, 'the old response must not write into either slot')
    assertMounted(root)
  })

  test('failed config persistence leaves live config unchanged and preserves the original file', () => {
    seedConfig()
    const config = api.读配置()
    const originalBytes = readFileSync(configPath)
    const backupPath = configPath + '.test-backup'
    renameSync(configPath, backupPath)
    mkdirSync(configPath)
    try {
      assert.throws(() => api.合并配置(config, { 模式: 'session', allSlotId: 'slot-a' }))
      assert.equal(config.模式, 'all')
      assert.equal(config.allSlotId, 'slot-b')
      assert.equal(readFileSync(backupPath).toString('utf8'), originalBytes.toString('utf8'))
    } finally {
      rmSync(configPath, { recursive: true, force: true })
      rmSync(configPath + '.tmp', { force: true })
      renameSync(backupPath, configPath)
    }
    assert.equal(readFileSync(configPath).toString('utf8'), originalBytes.toString('utf8'))
  })
})
