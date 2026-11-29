import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Exercise the real asynchronous handler bodies without rendering or mocking React/DOM.
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
function callback(name, environment) {
  const marker = `const ${name} = React.useCallback(`
  const start = client.indexOf(marker)
  assert.notEqual(start, -1, `Missing callback: ${name}`)
  const bodyStart = start + marker.length
  const end = client.indexOf('\n      }, [])', bodyStart)
  assert.notEqual(end, -1, `Missing callback boundary: ${name}`)
  const body = client.slice(bodyStart, end) + '\n      }'
  return Function(...Object.keys(environment), `return (${body})`)(...Object.values(environment))
}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function reader() {
  const requests = []
  const state = { value: { key: 'a' }, loading: false }
  const selected = { current: 'a' }
  const saving = { current: false }
  const pending = { current: false }
  const read = callback('readState', {
    savingRef: saving, stateRequest: { current: 0 }, 看哪份Ref: selected,
    statePending: pending, setStateLoading: value => { state.loading = value },
    setSt: value => { state.value = value }, API: '/mood',
    getJson: url => { const request = deferred(); requests.push({ url, ...request }); return request.promise },
  })
  return { read, requests, state, selected, saving, pending }
}

test('late response for the old record cannot replace the newly selected record', async () => {
  const r = reader()
  const a = r.read(true)
  assert.equal(r.state.value, null)
  assert.equal(r.pending.current, true)
  r.selected.current = 'b'
  const b = r.read(true)
  assert.equal(r.requests[1].url, '/mood/state?key=b')
  r.requests[1].resolve({ ok: true, key: 'b', mood: 42 })
  await b
  r.requests[0].resolve({ ok: true, key: 'a', mood: 90 })
  assert.equal(await a, null)
  assert.equal(r.state.value.key, 'b')
  assert.equal(r.state.value.mood, 42)
  assert.equal(r.state.loading, false)
})

test('a stale failure cannot clear the successfully loaded current record', async () => {
  const r = reader()
  const a = r.read(true)
  r.selected.current = 'b'
  const b = r.read(true)
  r.requests[1].resolve({ ok: true, key: 'b' })
  await b
  r.requests[0].reject(new Error('old request failed'))
  assert.equal(await a, null)
  assert.equal(r.state.value.key, 'b')
})

test('a response for a different target is rejected and the old state stays unavailable', async () => {
  const r = reader()
  const request = r.read(true)
  r.requests[0].resolve({ ok: true, key: 'different-record' })
  await assert.rejects(request, /所选记录不一致/)
  assert.equal(r.state.value, null)
  assert.equal(r.pending.current, false)
  assert.equal(r.state.loading, false)
})

test('the latest read failure clears stale state and finishes loading', async () => {
  const r = reader()
  const request = r.read()
  r.requests[0].reject(new Error('offline'))
  await assert.rejects(request, /offline/)
  assert.equal(r.state.value, null)
  assert.equal(r.pending.current, false)
})

test('background reads pause while saving but the confirmed save can refresh state', async () => {
  const r = reader()
  r.saving.current = true
  assert.equal(await r.read(), null)
  assert.equal(r.requests.length, 0)
  const request = r.read(true, true)
  r.requests[0].resolve({ ok: true, key: 'a' })
  await request
  assert.equal(r.state.value.key, 'a')
})

test('an old success timeout cannot clear a later persistent failure message', () => {
  let displayed = ''
  let nextId = 0
  const timers = new Map()
  const show = callback('showMessage', {
    msgTimer: { current: null }, setMsg: text => { displayed = text },
    setTimeout: fn => { timers.set(++nextId, fn); return nextId },
    clearTimeout: id => timers.delete(id),
  })
  show('saved', true)
  assert.equal(timers.size, 1)
  show('could not save')
  assert.equal(timers.size, 0)
  assert.equal(displayed, 'could not save')
  show('saved again', true)
  show('latest save', true)
  assert.equal(timers.size, 1)
  assert.equal(displayed, 'latest save')
  for (const fire of timers.values()) fire()
  assert.equal(displayed, '')
})

test('reset does not send a request during record loading or for a mismatched record', async () => {
  const marker = 'const onReset = '
  const start = client.indexOf(marker) + marker.length
  const end = client.indexOf('\n\n      if (!cfg)', start)
  assert.ok(start >= marker.length && end > start)
  const pending = { current: true }
  const selected = { current: 'b' }
  const calls = []
  const environment = {
    savingRef: { current: false }, st: { key: 'a' }, busy: '',
    statePending: pending, 看哪份Ref: selected, setBusy: () => {}, showMessage: () => {},
    postJson: (...args) => { calls.push(args); return Promise.resolve({ ok: true }) },
    readState: () => Promise.resolve(), flash: () => {}, API: '/mood',
  }
  const reset = Function(...Object.keys(environment), `return (${client.slice(start, end).trim()})`)(...Object.values(environment))
  await reset()
  pending.current = false
  await reset()
  assert.equal(calls.length, 0)
  selected.current = 'a'
  await reset()
  assert.deepEqual(calls, [['/mood/reset', { key: 'a' }]])
})
