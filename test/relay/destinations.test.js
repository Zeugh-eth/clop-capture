'use strict'

const { describe, it, after, before } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const { startRelay } = require('../helpers/relay-harness')
const { MockGateway } = require('../helpers/mock-gateway')
const { buildDestinations, deliverAll, getAdapter } = require('../../relay/destinations')
const { normalizeCapture } = require('../../relay/lib/capture')
const { Inbox } = require('../../relay/lib/inbox')
const { stableStringify, sha256Hex } = require('../../relay/lib/shared')
const { publicKeySpkiBase64, signTextBase64 } = require('../fixtures/keys/test-keypair')
const { validPayloads, smallScreenshot } = require('../fixtures/payloads/samples')

function signedHeaders (body) {
  const timestamp = String(Date.now())
  const nonce = crypto.randomUUID()
  return {
    'content-type': 'application/json',
    'x-signature': signTextBase64(`${timestamp}.${nonce}.${sha256Hex(stableStringify(body))}`),
    'x-public-key': publicKeySpkiBase64,
    'x-timestamp': timestamp,
    'x-nonce': nonce
  }
}

async function post (relay, body) {
  const res = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers: signedHeaders(body), body: JSON.stringify(body) })
  return { status: res.status, data: await res.json() }
}

/**
 * Mock Hermes webhook adapter. Verifies the generic V2 signature exactly as
 * gateway/platforms/webhook.py does: hex HMAC-SHA256 of "<timestamp>.<body>".
 */
class MockHermes {
  constructor (secret) {
    this.secret = secret
    this.requests = []
  }

  async start () {
    this.server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        const ts = req.headers['x-webhook-timestamp']
        const sig = req.headers['x-webhook-signature-v2']
        const expected = crypto.createHmac('sha256', this.secret).update(`${ts}.${raw}`).digest('hex')
        const fresh = Math.abs(Date.now() / 1000 - parseInt(ts, 10)) <= 300
        const valid = Boolean(sig) && fresh && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected.length === sig.length ? expected : sig + 'x'))
        this.requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw), valid })
        res.writeHead(valid ? 202 : 401, { 'content-type': 'application/json' })
        res.end(JSON.stringify(valid ? { status: 'accepted', route: 'clop' } : { error: 'Invalid signature' }))
      })
    })
    await new Promise(resolve => this.server.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${this.server.address().port}`
    return this
  }

  async stop () { await new Promise(resolve => this.server.close(resolve)) }
}

describe('destination registry', () => {
  it('knows openclaw, inbox (aliases claude-code, mcp) and hermes', () => {
    assert.equal(getAdapter('openclaw').type, 'openclaw')
    assert.equal(getAdapter('inbox').type, 'inbox')
    assert.equal(getAdapter('claude-code').type, 'inbox')
    assert.equal(getAdapter('mcp').type, 'inbox')
    assert.equal(getAdapter('hermes').type, 'hermes')
    assert.throws(() => getAdapter('nope'), /Unknown destination type/)
  })

  it('fails fast on bad adapter config', () => {
    assert.throws(() => buildDestinations([{ type: 'openclaw', agent: 'main' }], { env: {} }), /hookToken is required/)
    assert.throws(() => buildDestinations([{ type: 'openclaw', hookToken: 't' }], { env: {} }), /agent is required/)
    assert.throws(() => buildDestinations([{ type: 'hermes' }], { env: {} }), /secret is required/)
    assert.throws(() => buildDestinations([{ type: 'hermes', secret: 's', route: '../x' }], { env: {} }), /route/)
  })

  it('reports per-destination results and keeps going when one fails', async () => {
    const ok = { adapter: { deliver: async () => ({ message: 'fine' }) }, name: 'a', type: 'a', cfg: {} }
    const bad = { adapter: { deliver: async () => { throw new Error('boom') } }, name: 'b', type: 'b', cfg: {} }
    const res = await deliverAll([ok, bad], normalizeCapture(validPayloads.selected_text), {})
    assert.deepEqual(res, [
      { name: 'a', type: 'a', ok: true, message: 'fine' },
      { name: 'b', type: 'b', ok: false, error: 'boom' }
    ])
  })
})

describe('openclaw destination (through the relay)', () => {
  let gateway
  let relay

  before(async () => {
    gateway = await new MockGateway().start()
    relay = await startRelay({
      mode: 'local',
      allowedPublicKeys: [publicKeySpkiBase64],
      destinations: [{ type: 'openclaw', gateway: gateway.url, hookToken: 'mock-hook-token', agent: 'main', channel: 'last' }]
    })
  })
  after(async () => { await relay.close(); await gateway.stop() })

  it('posts the same /hooks/agent payload as before destinations existed', async () => {
    const body = { ...validPayloads.text_url, conversationId: 'conv-1' }
    const { status, data } = await post(relay, body)
    assert.equal(status, 200)
    assert.equal(data.message, 'Capture delivered')

    const req = gateway.getRequests().at(-1)
    assert.equal(req.url, '/hooks/agent')
    assert.equal(req.headers.authorization, 'Bearer mock-hook-token')
    assert.equal(req.body.agentId, 'main')
    assert.equal(req.body.deliver, true)
    assert.equal(req.body.channel, 'last')
    assert.equal(req.body.sessionKey, 'hook:capture:conv-1')
    assert.ok(req.body.message.startsWith('[capture:browser-extension]'))
    assert.ok(req.body.message.includes(`URL: ${body.url}`))
    assert.ok(req.body.message.includes('Mode: text_url'))
  })

  it('saves screenshots under the data dir and links them via /captures/', async () => {
    const { status } = await post(relay, validPayloads.screenshot)
    assert.equal(status, 200)
    const msg = gateway.getRequests().at(-1).body.message
    const m = msg.match(/Screenshot: (http:\/\/\S+\/captures\/([\w-]+\.jpg))/)
    assert.ok(m, msg)
    assert.ok(fs.existsSync(path.join(relay.tmpDir, 'captures', m[2])))
    const img = await fetch(`${relay.baseUrl}/captures/${m[2]}`)
    assert.equal(img.status, 200)
  })

  it('returns 502 naming the destination when the gateway rejects', async () => {
    gateway.responseStatus = 401
    gateway.responseBody = { error: 'bad token' }
    try {
      const { status, data } = await post(relay, validPayloads.selected_text)
      assert.equal(status, 502)
      assert.match(data.error, /^Failed to deliver: openclaw: /)
    } finally {
      gateway.responseStatus = 200
      gateway.responseBody = {}
    }
  })
})

describe('legacy config (top-level openclaw* fields)', () => {
  it('still delivers to OpenClaw with no destinations list', async () => {
    const gateway = await new MockGateway().start()
    const relay = await startRelay({
      allowedPublicKeys: [publicKeySpkiBase64],
      openclawGateway: gateway.url,
      openclawHookToken: 'mock-hook-token',
      openclawAgent: 'cta'
    })
    try {
      assert.deepEqual(relay.config.destinations.map(d => d.type), ['openclaw'])
      const { status } = await post(relay, validPayloads.selected_text)
      assert.equal(status, 200)
      assert.equal(gateway.getRequests().at(-1).body.agentId, 'cta')
    } finally {
      await relay.close()
      await gateway.stop()
    }
  })
})

describe('inbox destination (Claude Code / MCP)', () => {
  it('writes the capture and its screenshot to the inbox folder', async () => {
    const relay = await startRelay({ mode: 'local', allowedPublicKeys: [publicKeySpkiBase64], destinations: [{ type: 'claude-code' }] })
    try {
      const body = { ...validPayloads.everything, prompt: 'what is this?' }
      const { status, data } = await post(relay, body)
      assert.equal(status, 200)
      assert.equal(data.message, 'Saved to inbox')

      const inbox = new Inbox(relay.inboxDir)
      const [rec] = inbox.list()
      assert.equal(rec.status, 'new')
      assert.equal(rec.mode, 'everything')
      assert.equal(rec.prompt, 'what is this?')
      assert.equal(rec.url, body.url)
      assert.equal(rec.screenshot, undefined, 'base64 is not kept in the JSON record')
      assert.equal(inbox.readScreenshot(rec), smallScreenshot.replace(/^data:image\/\w+;base64,/, ''))
      assert.equal((fs.statSync(path.join(relay.inboxDir, `${rec.id}.json`)).mode & 0o777), 0o600)

      // Inbox-only relays never expose screenshots over HTTP.
      const res = await fetch(`${relay.baseUrl}/captures/${rec.screenshotFile}`)
      assert.equal(res.status, 404)
    } finally {
      await relay.close()
    }
  })
})

describe('hermes destination', () => {
  let hermes
  before(async () => { hermes = await new MockHermes('hermes-test-secret').start() })
  after(async () => { await hermes.stop() })

  it('posts a V2-signed webhook to /webhooks/<route> that Hermes accepts', async () => {
    const relay = await startRelay({
      mode: 'local',
      allowedPublicKeys: [publicKeySpkiBase64],
      destinations: [{ type: 'hermes', url: hermes.url, route: 'clop', secret: 'hermes-test-secret' }]
    })
    try {
      const body = { ...validPayloads.text_url, prompt: 'look at this' }
      const { status, data } = await post(relay, body)
      assert.equal(status, 200)
      assert.equal(data.destinations[0].name, 'hermes')
      assert.equal(data.destinations[0].ok, true)

      const req = hermes.requests.at(-1)
      assert.equal(req.url, '/webhooks/clop')
      assert.equal(req.valid, true)
      assert.equal(req.body.event_type, 'clop_capture')
      assert.equal(req.body.url, body.url)
      assert.equal(req.body.prompt, 'look at this')
      assert.ok(req.body.text.includes('Message: look at this'))
    } finally {
      await relay.close()
    }
  })

  it('links (not inlines) screenshots and fails clearly on a wrong secret', async () => {
    const relay = await startRelay({
      mode: 'local',
      allowedPublicKeys: [publicKeySpkiBase64],
      destinations: [{ type: 'hermes', url: hermes.url, secret: 'wrong-secret' }]
    })
    try {
      const { status, data } = await post(relay, validPayloads.screenshot)
      assert.equal(status, 502)
      assert.match(data.error, /hermes: Hermes returned 401/)
      const req = hermes.requests.at(-1)
      assert.equal(req.body.hasScreenshot, true)
      assert.match(req.body.screenshotUrl, /\/captures\/[\w-]+\.jpg$/)
      assert.ok(!JSON.stringify(req.body).includes(validPayloads.screenshot.screenshot.slice(30, 80)))
    } finally {
      await relay.close()
    }
  })
})

describe('several destinations at once', () => {
  it('delivers to inbox + openclaw + hermes and succeeds when one is down', async () => {
    const gateway = await new MockGateway().start()
    const hermes = await new MockHermes('s3cret').start()
    const relay = await startRelay({
      mode: 'local',
      allowedPublicKeys: [publicKeySpkiBase64],
      destinations: [
        { type: 'inbox' },
        { type: 'openclaw', gateway: gateway.url, hookToken: 'mock-hook-token', agent: 'main' },
        { type: 'hermes', url: 'http://127.0.0.1:1', secret: 's3cret', name: 'hermes-down' },
        { type: 'hermes', url: hermes.url, secret: 's3cret' }
      ]
    })
    try {
      const { status, data } = await post(relay, validPayloads.selected_text)
      assert.equal(status, 200)
      assert.deepEqual(data.destinations.map(d => [d.name, d.ok]), [
        ['inbox', true], ['openclaw', true], ['hermes-down', false], ['hermes-2', true]
      ])
      assert.match(data.message, /failed: hermes-down: Hermes connection error/)
      assert.equal(new Inbox(relay.inboxDir).list().length, 1)
      assert.equal(gateway.getRequests().length, 1)
      assert.equal(hermes.requests.length, 1)

      const health = await (await fetch(`${relay.baseUrl}/api/health`)).json()
      assert.deepEqual(health.destinations, ['inbox', 'openclaw', 'hermes-down', 'hermes-2'])
      assert.equal(health.agent, 'main')
    } finally {
      await relay.close()
      await gateway.stop()
      await hermes.stop()
    }
  })
})
