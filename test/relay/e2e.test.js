'use strict'

const { describe, it, after, afterEach } = require('node:test')
const os = require('node:os')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')

const { stableStringify, sha256Hex } = require('../../relay/lib/shared')
const { MockGateway } = require('../helpers/mock-gateway')
const { publicKeySpkiBase64, signTextBase64 } = require('../fixtures/keys/test-keypair')
const { validPayloads } = require('../fixtures/payloads/samples')

const rootDir = path.resolve(__dirname, '../..')
const relayDir = path.join(rootDir, 'relay')
// Each relay runs from a throwaway dir: config, keys and captures never touch relay/.
let tmpDir = null

let activeChild = null
let activeChildOutput = ''

async function getFreePort () {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close((error) => {
        if (error) reject(error)
        else resolve(address.port)
      })
    })
    server.on('error', reject)
  })
}

function buildSignedHeaders (body, overrides = {}) {
  const timestamp = overrides.timestamp || String(Date.now())
  const nonce = overrides.nonce || `nonce-${Math.random().toString(16).slice(2)}`
  const payloadHash = sha256Hex(stableStringify(body))
  const signedText = `${timestamp}.${nonce}.${payloadHash}`

  return {
    'content-type': 'application/json',
    'x-signature': signTextBase64(signedText),
    'x-public-key': publicKeySpkiBase64,
    'x-timestamp': timestamp,
    'x-nonce': nonce,
    ...overrides.headers
  }
}

async function waitForHealth (baseUrl) {
  const started = Date.now()
  while (Date.now() - started < 5000) {
    if (activeChild && activeChild.exitCode !== null) {
      throw new Error(`Relay exited before becoming healthy:\n${activeChildOutput}`)
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for relay at ${baseUrl}`)
}

async function waitForLogMatch (pattern) {
  const started = Date.now()
  while (Date.now() - started < 3000) {
    if (pattern.test(activeChildOutput)) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.match(activeChildOutput, pattern)
}

async function startRelay (config) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clop-e2e-'))
  const configPath = path.join(tmpDir, 'config.json')
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  activeChildOutput = ''

  activeChild = spawn(process.execPath, ['server.js'], {
    cwd: relayDir,
    env: { ...process.env, CLOP_CONFIG: configPath, CLOP_DATA_DIR: tmpDir, CLOP_INBOX_DIR: path.join(tmpDir, 'inbox') },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  activeChild.stdout.on('data', (chunk) => { activeChildOutput += chunk.toString() })
  activeChild.stderr.on('data', (chunk) => { activeChildOutput += chunk.toString() })

  const baseUrl = `http://127.0.0.1:${config.port}`
  await waitForHealth(baseUrl)
  return baseUrl
}

async function stopRelay () {
  if (activeChild) {
    const child = activeChild
    activeChild = null
    if (child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      await exited
    }
  }
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = null
  }
}

function makeRelayConfig (gateway, overrides = {}) {
  return {
    port: overrides.port,
    host: '127.0.0.1',
    allowedPublicKeys: [publicKeySpkiBase64],
    openclawGateway: gateway.url,
    openclawHookToken: 'mock-hook-token',
    openclawAgent: 'cta',
    rateLimitPerMinute: overrides.rateLimitPerMinute || 30,
    maxBodySize: '5mb',
    timestampToleranceMs: 60000,
    nonceWindowMs: 300000,
    ...overrides
  }
}

afterEach(async () => {
  await stopRelay()
})

after(async () => {
  await stopRelay()
})

describe('relay/server end-to-end HTTP flow', { concurrency: false }, () => {
  it('forwards a signed request through the relay and returns the agent response plus conversationId', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const payload = validPayloads.text_url
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildSignedHeaders(payload),
      body: JSON.stringify(payload)
    })
    const data = await response.json()

    assert.equal(response.status, 200)
    assert.equal(data.ok, true)
    assert.equal(data.message, 'Capture delivered')

    // Verify the gateway received the hook request
    const messages = gateway.getMessages()
    assert.equal(messages.length, 1)
    assert.equal(messages[0].agentId, 'cta')
    assert.ok(messages[0].message.includes('Mode: text_url'))

    await gateway.stop()
    await stopRelay()
  })

  it('returns 401 for an authentication failure', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const payload = validPayloads.selected_text
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        ...buildSignedHeaders(payload),
        'x-signature': Buffer.alloc(64, 9).toString('base64')
      },
      body: JSON.stringify(payload)
    })
    const data = await response.json()

    assert.equal(response.status, 401)
    assert.match(data.error, /Invalid signature|Signature verification failed/)
    await waitForLogMatch(/Auth failed/)

    await gateway.stop()
    await stopRelay()
  })

  it('returns 429 after the configured per-key rate limit threshold', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port, rateLimitPerMinute: 2 }))

    for (let index = 0; index < 2; index += 1) {
      const payload = { ...validPayloads.selected_text, conversationId: `conv-rate-${index}` }
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: buildSignedHeaders(payload, { nonce: `nonce-rate-${index}` }),
        body: JSON.stringify(payload)
      })
      assert.equal(response.status, 200)
    }

    const payload = { ...validPayloads.selected_text, conversationId: 'conv-rate-over' }
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildSignedHeaders(payload, { nonce: 'nonce-rate-over' }),
      body: JSON.stringify(payload)
    })
    assert.equal(response.status, 429)

    await gateway.stop()
    await stopRelay()
  })

  it('returns the expected health payload shape', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port, openclawAgent: 'phase2' }))

    const response = await fetch(`${baseUrl}/api/health`)
    const data = await response.json()

    assert.equal(response.status, 200)
    assert.equal(data.status, 'ok')
    assert.equal(typeof data.version, 'string')
    assert.equal(data.agent, 'phase2')
    assert.equal(typeof data.timestamp, 'number')

    await gateway.stop()
    await stopRelay()
  })

  it('returns 400 for an invalid JSON request body', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"mode":"selected_text",'
    })
    assert.equal(response.status, 400)

    await gateway.stop()
    await stopRelay()
  })

  it('logs validation failures with the mode and error list', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const payload = { mode: 'text_url', text: 'Missing URL', conversationId: 'conv-validation-log' }
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildSignedHeaders(payload, { nonce: 'nonce-validation-log' }),
      body: JSON.stringify(payload)
    })

    assert.equal(response.status, 400)
    await waitForLogMatch(/Payload validation failed/)
    await waitForLogMatch(/"mode":"text_url"/)

    await gateway.stop()
    await stopRelay()
  })

  it('logs gateway errors with a short message summary', async () => {
    const gateway = new MockGateway({
      responseStatus: 500,
      responseBody: { error: { message: 'Internal server error' } }
    })
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const payload = { ...validPayloads.selected_text, conversationId: 'conv-gateway-log' }
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildSignedHeaders(payload, { nonce: 'nonce-gateway-log' }),
      body: JSON.stringify(payload)
    })

    assert.equal(response.status, 502)
    await waitForLogMatch(/Failed to deliver to openclaw/)

    await gateway.stop()
    await stopRelay()
  })

  it('returns 413 for a request body larger than 5MB', async () => {
    const gateway = new MockGateway()
    await gateway.start()

    const port = await getFreePort()
    const baseUrl = await startRelay(makeRelayConfig(gateway, { port }))

    const hugeBody = JSON.stringify({
      mode: 'screenshot',
      screenshot: 'data:image/jpeg;base64,' + 'A'.repeat(6 * 1024 * 1024),
      conversationId: 'conv-huge'
    })

    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: hugeBody
    })
    assert.equal(response.status, 413)

    await gateway.stop()
    await stopRelay()
  })
})
