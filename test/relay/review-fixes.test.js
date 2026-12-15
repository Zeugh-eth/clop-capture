'use strict'

// Regression tests for the review findings on PR #1.

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const { startRelay, installChromeStub } = require('../helpers/relay-harness')
const { MockGateway } = require('../helpers/mock-gateway')
const { loadConfig } = require('../../relay/config')
const { buildDestinations } = require('../../relay/destinations')
const { normalizeCapture } = require('../../relay/lib/capture')
const { Inbox } = require('../../relay/lib/inbox')
const { stableStringify, sha256Hex } = require('../../relay/lib/shared')
const { publicKeySpkiBase64, signTextBase64 } = require('../fixtures/keys/test-keypair')
const { validPayloads } = require('../fixtures/payloads/samples')

const relayDir = path.join(__dirname, '../../relay')
const importExt = (name) => import(pathToFileURL(path.join(__dirname, '../../extension/lib', name)).href)
const example = (name) => JSON.parse(fs.readFileSync(path.join(relayDir, 'examples', name), 'utf8'))

async function post (relay, body) {
  const timestamp = String(Date.now())
  const nonce = crypto.randomUUID()
  const res = await fetch(`${relay.baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signature': signTextBase64(`${timestamp}.${nonce}.${sha256Hex(stableStringify(body))}`),
      'x-public-key': publicKeySpkiBase64,
      'x-timestamp': timestamp,
      'x-nonce': nonce
    },
    body: JSON.stringify(body)
  })
  return { status: res.status, data: await res.json() }
}

let tmp
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clop-review-')) })
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

function writeConfig (cfg, file = path.join(tmp, 'config.json')) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(cfg))
  return file
}

describe('large encrypted screenshots', () => {
  it('sends a multi-megabyte screenshot end to end, byte for byte', async () => {
    const relay = await startRelay({ mode: 'remote', host: '127.0.0.1', destinations: [{ type: 'inbox' }] })
    try {
      const store = installChromeStub()
      store.clopRelayUrl = relay.baseUrl
      const { getPublicKey } = await importExt('crypto.js')
      const cfg = JSON.parse(fs.readFileSync(relay.configPath, 'utf8'))
      fs.writeFileSync(relay.configPath, JSON.stringify({ ...cfg, allowedPublicKeys: [await getPublicKey()] }))

      // 2.6 MB image -> ~3.5 MB base64 -> ~4.6 MB encrypted body, under the 5 MiB limit.
      const image = crypto.randomBytes(2600000)
      const { sendChat } = await importExt('api.js')
      const res = await sendChat({ mode: 'screenshot', screenshot: 'data:image/jpeg;base64,' + image.toString('base64') })
      assert.equal(res.ok, true)

      const inbox = new Inbox(relay.inboxDir)
      const [rec] = inbox.list()
      assert.ok(fs.readFileSync(inbox.screenshotPath(rec)).equals(image))
    } finally {
      await relay.close()
    }
  })
})

describe('allowlist reload fails closed', () => {
  const cases = {
    'allowedPublicKeys removed': (file, cfg) => { delete cfg.allowedPublicKeys; fs.writeFileSync(file, JSON.stringify(cfg)) },
    'allowedPublicKeys null': (file, cfg) => fs.writeFileSync(file, JSON.stringify({ ...cfg, allowedPublicKeys: null })),
    'allowedPublicKeys a string containing the key': (file, cfg) => fs.writeFileSync(file, JSON.stringify({ ...cfg, allowedPublicKeys: cfg.allowedPublicKeys[0] })),
    'config file invalid JSON': (file) => fs.writeFileSync(file, '{ "allowedPublicKeys": ['),
    'config file deleted': (file) => fs.unlinkSync(file)
  }
  for (const [name, change] of Object.entries(cases)) {
    it(`${name}: a paired browser loses access, and gets it back when the list returns`, async () => {
      const relay = await startRelay({ mode: 'local', allowedPublicKeys: [publicKeySpkiBase64], destinations: [{ type: 'inbox' }] })
      try {
        assert.equal((await post(relay, validPayloads.selected_text)).status, 200)
        const original = fs.readFileSync(relay.configPath, 'utf8')
        change(relay.configPath, JSON.parse(original))
        const denied = await post(relay, validPayloads.selected_text)
        assert.equal(denied.status, 401)
        assert.equal(denied.data.error, 'Public key not authorized')
        fs.writeFileSync(relay.configPath, original)
        assert.equal((await post(relay, validPayloads.selected_text)).status, 200)
      } finally {
        await relay.close()
      }
    })
  }
})

describe('legacy OpenClaw config', () => {
  it('without a gateway URL still goes to OpenClaw, with the old defaults', () => {
    const cfg = loadConfig({ env: {}, configPath: writeConfig({ host: '0.0.0.0', openclawHookToken: 'tok' }) })
    const [dest, ...rest] = buildDestinations(cfg.destinations, { env: {} })
    assert.equal(rest.length, 0)
    assert.equal(dest.type, 'openclaw')
    assert.equal(dest.cfg.gateway, 'http://127.0.0.1:18789')
    assert.equal(dest.cfg.agent, 'main', 'old config.example.json default')
    assert.equal(dest.cfg.hookToken, 'tok')
  })

  it('any single legacy field is enough, and a missing token is an error rather than the inbox', () => {
    for (const field of ['openclawGateway', 'openclawAgent', 'deliveryChannel']) {
      const cfg = loadConfig({ env: {}, configPath: writeConfig({ host: '0.0.0.0', [field]: 'http://127.0.0.1:1' }) })
      assert.throws(() => buildDestinations(cfg.destinations, { env: {} }), /openclaw: hookToken is required/, field)
    }
  })

  it('without host and mode refuses to start and explains how to migrate', () => {
    const configPath = writeConfig({ allowedPublicKeys: [], openclawGateway: 'http://127.0.0.1:18789', openclawHookToken: 'tok' })
    assert.throws(() => loadConfig({ env: {}, configPath }), (err) => {
      assert.match(err.message, /"mode": "remote"/)
      assert.match(err.message, /"mode": "local"/)
      assert.match(err.message, /0\.0\.0\.0/)
      return true
    })
    const child = spawnSync(process.execPath, ['server.js'], { cwd: relayDir, env: { ...process.env, CLOP_CONFIG: configPath }, encoding: 'utf8', timeout: 5000 })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /"mode": "remote"/)
  })

  it('starts once the mode is chosen in the file, by env or by host', () => {
    const legacy = { openclawHookToken: 'tok' }
    const pick = (extra, env = {}) => {
      const { mode, host } = loadConfig({ env, configPath: writeConfig({ ...legacy, ...extra }) })
      return [mode, host]
    }
    assert.deepEqual(pick({ mode: 'remote' }), ['remote', '0.0.0.0'])
    assert.deepEqual(pick({ mode: 'local' }), ['local', '127.0.0.1'])
    assert.deepEqual(pick({ host: '127.0.0.1' }), ['local', '127.0.0.1'])
    assert.deepEqual(pick({}, { CLOP_MODE: 'remote' }), ['remote', '0.0.0.0'])
    assert.deepEqual(pick({}, { CLOP_HOST: '0.0.0.0' }), ['remote', '0.0.0.0'])
  })
})

describe('MCP server uses the relay inbox dir', () => {
  const runMcp = (env, args = []) => {
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_captures', arguments: {} } }) + '\n'
    const clean = { ...process.env, HOME: tmp, ...env }
    if (!env.CLOP_INBOX_DIR) delete clean.CLOP_INBOX_DIR
    // Run from another directory, as an MCP client would.
    return spawnSync(process.execPath, [path.join(relayDir, 'mcp-server.js'), ...args], { cwd: os.tmpdir(), env: clean, input, encoding: 'utf8', timeout: 5000 })
  }
  const seed = (dir) => {
    const capture = normalizeCapture(validPayloads.selected_text)
    new Inbox(dir).add(capture)
    return capture.id
  }

  it('finds captures in destinations[].dir via CLOP_CONFIG or --config', () => {
    const id = seed(path.join(tmp, 'custom'))
    const file = writeConfig({ destinations: [{ type: 'claude-code', dir: path.join(tmp, 'custom') }] })
    assert.match(runMcp({ CLOP_CONFIG: file }).stdout, new RegExp(id))
    assert.match(runMcp({}, ['--config', file]).stdout, new RegExp(id))
  })

  it('resolves a relative dir against the config file in both processes', () => {
    const file = writeConfig({ destinations: [{ type: 'inbox', dir: 'my-inbox' }] })
    const cfg = loadConfig({ env: {}, configPath: file })
    const [dest] = buildDestinations(cfg.destinations, { env: {} })
    assert.equal(dest.cfg.dir, path.join(tmp, 'my-inbox'))
    const id = seed(dest.cfg.dir)
    assert.match(runMcp({ CLOP_CONFIG: file }).stdout, new RegExp(id))
  })

  it('--dir beats CLOP_INBOX_DIR, which beats the config file', () => {
    const ids = ['flag', 'env', 'file'].map(n => seed(path.join(tmp, n)))
    const CLOP_CONFIG = writeConfig({ destinations: [{ type: 'inbox', dir: path.join(tmp, 'file') }] })
    const CLOP_INBOX_DIR = path.join(tmp, 'env')
    assert.match(runMcp({ CLOP_CONFIG, CLOP_INBOX_DIR }, ['--dir', path.join(tmp, 'flag')]).stdout, new RegExp(ids[0]))
    assert.match(runMcp({ CLOP_CONFIG, CLOP_INBOX_DIR }).stdout, new RegExp(ids[1]))
    const cfg = loadConfig({ env: {}, configPath: CLOP_CONFIG })
    assert.equal(buildDestinations(cfg.destinations, { env: { CLOP_INBOX_DIR } })[0].cfg.dir, CLOP_INBOX_DIR, 'relay agrees')
  })

  it('refuses to guess between several inboxes or with an unreadable config', () => {
    const many = runMcp({ CLOP_CONFIG: writeConfig({ destinations: [{ type: 'inbox', dir: '/a' }, { type: 'inbox', dir: '/b' }] }) })
    assert.equal(many.status, 1)
    assert.match(many.stderr, /--dir/)
    const missing = runMcp({ CLOP_CONFIG: path.join(tmp, 'typo.json') })
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /typo\.json/)
  })

  it('CLOP_DESTINATIONS picks the same inbox in both processes, exact type before alias', () => {
    const ids = { mcp: seed(path.join(tmp, 'archive')), inbox: seed(path.join(tmp, 'main')) }
    const CLOP_CONFIG = writeConfig({
      destinations: [{ type: 'mcp', dir: path.join(tmp, 'archive') }, { type: 'inbox', dir: path.join(tmp, 'main') }]
    })
    for (const [type, dir] of [['inbox', 'main'], ['mcp', 'archive']]) {
      const env = { CLOP_DESTINATIONS: type }
      const cfg = loadConfig({ env, configPath: CLOP_CONFIG })
      assert.equal(buildDestinations(cfg.destinations, { env })[0].cfg.dir, path.join(tmp, dir), 'relay')
      assert.match(runMcp({ CLOP_CONFIG, ...env }).stdout, new RegExp(ids[type]), 'MCP server')
    }
    const both = runMcp({ CLOP_CONFIG, CLOP_DESTINATIONS: 'inbox,mcp' })
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--dir/)
  })

  it('still reads the configured inbox when CLOP_DESTINATIONS selects only webhooks', () => {
    const id = seed(path.join(tmp, 'archive'))
    const hermes = { type: 'hermes', secret: 's' }
    const env = { CLOP_DESTINATIONS: 'hermes' }
    const one = writeConfig({ destinations: [{ type: 'inbox', dir: path.join(tmp, 'archive') }, hermes] })
    assert.match(runMcp({ CLOP_CONFIG: one, ...env }).stdout, new RegExp(id))
    const two = writeConfig({ destinations: [{ type: 'inbox', dir: '/a' }, { type: 'inbox', dir: '/b' }, hermes] })
    assert.equal(runMcp({ CLOP_CONFIG: two, ...env }).status, 1)
  })

  it('both processes refuse a relative CLOP_INBOX_DIR', () => {
    const env = { CLOP_INBOX_DIR: 'captures' }
    assert.throws(() => buildDestinations([{ type: 'inbox' }], { env }), /CLOP_INBOX_DIR must be an absolute path/)
    const mcp = runMcp(env)
    assert.equal(mcp.status, 1)
    assert.match(mcp.stderr, /CLOP_INBOX_DIR must be an absolute path/)
  })

  it('uses the default inbox when the config names no dir', () => {
    const id = seed(path.join(tmp, '.clop', 'inbox'))
    assert.match(runMcp({ CLOP_CONFIG: writeConfig({ destinations: [{ type: 'inbox' }] }) }).stdout, new RegExp(id))
  })
})

describe('environment overrides destination settings from the file', () => {
  it('openclaw: shipped example plus env credentials', async () => {
    const env = { CLOP_OPENCLAW_GATEWAY: 'http://127.0.0.1:2', CLOP_OPENCLAW_HOOK_TOKEN: 'real', CLOP_OPENCLAW_AGENT: 'other' }
    const [d] = buildDestinations(example('config.vps-openclaw.json').destinations, { env })
    assert.equal(d.cfg.gateway, env.CLOP_OPENCLAW_GATEWAY)
    assert.equal(d.cfg.hookToken, 'real')
    assert.equal(d.cfg.agent, 'other')

    const gateway = await new MockGateway({ hookToken: 'real' }).start()
    const relay = await startRelay({ ...example('config.vps-openclaw.json'), mode: 'local', host: '127.0.0.1', allowedPublicKeys: [publicKeySpkiBase64] },
      { env: { ...env, CLOP_OPENCLAW_GATEWAY: gateway.url } })
    try {
      assert.equal((await post(relay, validPayloads.selected_text)).status, 200)
      assert.equal(gateway.getRequests()[0].headers.authorization, 'Bearer real')
    } finally {
      await relay.close()
      await gateway.stop()
    }
  })

  it('hermes: shipped example plus env credentials', () => {
    const env = { CLOP_HERMES_URL: 'http://127.0.0.1:3/', CLOP_HERMES_ROUTE: 'other', CLOP_HERMES_SECRET: 'real' }
    const [d] = buildDestinations(example('config.vps-hermes.json').destinations, { env })
    assert.equal(d.cfg.url, 'http://127.0.0.1:3')
    assert.equal(d.cfg.route, 'other')
    assert.equal(d.cfg.secret, 'real')
  })

  it('refuses an override that would apply to several destinations of one type', () => {
    const two = [{ type: 'hermes', secret: 'a', url: 'http://127.0.0.1:1' }, { type: 'hermes', secret: 'b', url: 'http://127.0.0.1:2' }]
    assert.throws(() => buildDestinations(two, { env: { CLOP_HERMES_SECRET: 'x' } }), /CLOP_HERMES_SECRET/)
    assert.deepEqual(buildDestinations(two, { env: {} }).map(d => d.cfg.secret), ['a', 'b'])
  })

  it('CLOP_DESTINATIONS matches file entries through aliases', () => {
    const configPath = writeConfig({ destinations: [{ type: 'claude-code', dir: path.join(tmp, 'x') }] })
    const cfg = loadConfig({ env: { CLOP_DESTINATIONS: 'inbox' }, configPath })
    assert.equal(cfg.destinations[0].dir, path.join(tmp, 'x'))
  })
})

describe('inbox deletion as documented in SECURITY.md', () => {
  it('everything about a capture is in <id>.* and done captures stay on disk until deleted', () => {
    const inbox = new Inbox(tmp)
    const capture = normalizeCapture(validPayloads.everything)
    inbox.add(capture)
    inbox.markDone(capture.id)
    const files = fs.readdirSync(tmp)
    assert.equal(files.length, 2)
    assert.ok(files.every(f => f.startsWith(`${capture.id}.`)))
    for (const f of files) fs.unlinkSync(path.join(tmp, f))
    assert.deepEqual(inbox.list({ status: 'all' }), [])
  })
})
