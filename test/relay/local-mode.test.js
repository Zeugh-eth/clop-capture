'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')

const { loadConfig } = require('../../relay/config')

const relayDir = path.join(__dirname, '../../relay')
const noFile = path.join(os.tmpdir(), 'clop-no-such-config.json')

describe('relay config: local vs remote', () => {
  it('defaults to local mode on 127.0.0.1 with the inbox destination', () => {
    const cfg = loadConfig({ env: {}, configPath: noFile })
    assert.equal(cfg.mode, 'local')
    assert.equal(cfg.host, '127.0.0.1')
    assert.equal(cfg.requireEncryption, false)
    assert.deepEqual(cfg.destinations, [{ type: 'inbox' }])
  })

  it('refuses to start local mode on a non-loopback interface', () => {
    assert.throws(() => loadConfig({ env: {}, overrides: { mode: 'local', host: '0.0.0.0' } }), /local mode only binds to 127\.0\.0\.1/)
  })

  it('treats a legacy config listening on 0.0.0.0 as remote, requiring encryption', () => {
    const cfg = loadConfig({
      env: {},
      overrides: { host: '0.0.0.0', port: 3847, allowedPublicKeys: [], openclawGateway: 'http://127.0.0.1:18789', openclawHookToken: 't', openclawAgent: 'main' }
    })
    assert.equal(cfg.mode, 'remote')
    assert.equal(cfg.requireEncryption, true)
    assert.equal(cfg.destinations[0].type, 'openclaw')
    assert.equal(cfg.destinations[0].agent, 'main')
  })

  it('remote mode defaults to 0.0.0.0 and can opt out of required encryption explicitly', () => {
    const cfg = loadConfig({ env: {}, overrides: { mode: 'remote', host: undefined, requireEncryption: false } })
    assert.equal(cfg.host, '0.0.0.0')
    assert.equal(cfg.requireEncryption, false)
  })

  it('CLOP_* env picks mode, port and destinations', () => {
    const cfg = loadConfig({
      env: { CLOP_MODE: 'local', CLOP_PORT: '4000', CLOP_DESTINATIONS: 'inbox, hermes' },
      overrides: { destinations: [{ type: 'hermes', secret: 'abc', route: 'clop' }] }
    })
    assert.equal(cfg.port, 4000)
    assert.deepEqual(cfg.destinations, [{ type: 'inbox' }, { type: 'hermes', secret: 'abc', route: 'clop' }])
  })

  it('rejects an empty destination list', () => {
    assert.throws(() => loadConfig({ env: {}, overrides: { destinations: [] } }), /destinations must be a non-empty array/)
  })
})

describe('clop-relay --local (real process)', () => {
  it('starts with no config file, listens only on 127.0.0.1, and serves health', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clop-local-'))
    const port = await new Promise((resolve) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    })
    const child = spawn(process.execPath, ['server.js', '--local', '--port', String(port)], {
      cwd: relayDir,
      env: { ...process.env, CLOP_CONFIG: path.join(tmp, 'config.json'), CLOP_DATA_DIR: tmp, CLOP_INBOX_DIR: path.join(tmp, 'inbox') },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    child.stdout.on('data', c => { out += c })
    child.stderr.on('data', c => { out += c })
    try {
      let health
      for (let i = 0; i < 100 && !health; i++) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/health`)
          if (res.ok) health = await res.json()
        } catch {}
        if (!health) await new Promise(resolve => setTimeout(resolve, 50))
      }
      assert.ok(health, out)
      assert.equal(health.mode, 'local')
      assert.equal(health.encryptionRequired, false)
      assert.deepEqual(health.destinations, ['inbox'])
      assert.match(out, /local mode\) running on http:\/\/127\.0\.0\.1:/)
      assert.ok(fs.existsSync(path.join(tmp, 'x25519-keys.json')), 'keys live in the data dir')
    } finally {
      child.kill('SIGTERM')
      await new Promise(resolve => child.once('exit', resolve))
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
