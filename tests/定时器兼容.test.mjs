// ⭐ 0.9.9（issue #23）：DSH 0.4 把 timer 服务改名成 `std:timer`。
//   还写 `inject: ['timer']` 的插件会一直 pending（等一个不存在的服务），整个插件不激活 ——
//   0.4.0-rc.1 上实测：`dsh: warning: 1 entry did not activate feiyu-mood (dsh-feiyu-mood): pending (waiting for service: timer)`。
//
//   这里要的只是「每 3 秒 tick 一次」—— 改成 Node 自带的 setInterval，不依赖宿主的服务键，
//   0.2 / 0.3 / 0.4 都能跑。清理仍然交给 ctx.effect（插件卸载 / 重载时 clearInterval）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const 家 = fs.mkdtempSync(path.join(os.tmpdir(), 'mood-timer-'))
process.env.DSH_HOME = 家

const 插件 = await import('../lib/index.js')

test('inject 里不再有 timer，也不写 std:timer（两个版本都认）', () => {
  assert.ok(Array.isArray(插件.inject))
  assert.ok(!插件.inject.includes('timer'), '还注入 timer → DSH 0.4 上会一直 pending')
  assert.ok(!插件.inject.includes('std:timer'), '别写 std:timer → 0.3 及以前没有这个服务')
  for (const s of ['systemPrompt', 'agents', 'webServer', 'llm']) {
    assert.ok(插件.inject.includes(s), '少了 ' + s)
  }
})

test('源码里不再调用 ctx.interval / ctx.timer（timer 服务混进来的 helper）', () => {
  const 源 = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  const 代码 = 源.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
  assert.ok(!/ctx\.interval\s*\(/.test(代码), '还有 ctx.interval(')
  assert.ok(!/ctx\.timer\b/.test(代码), '还有 ctx.timer')
  assert.ok(/setInterval\(tick,\s*3000\)/.test(代码), 'tick 应该用 setInterval 起')
})
