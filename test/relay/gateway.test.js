'use strict'

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')

const { sendToAgent, formatContent } = require('../../relay/openclaw-client')
const { smallScreenshot } = require('../fixtures/payloads/samples')

/** Simple mock OpenClaw gateway that accepts /hooks/agent POST requests */
class MockHookServer {
  constructor (opts = {}) {
    this.requests = []
    this.responseStatus = opts.responseStatus || 200
    this.responseBody = opts.responseBody || '{}'
    this.delay = opts.delay || 0
    this.server = null
    this.port = 0
  }

  async start () {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => {
        let body = ''
        req.on('data', c => { body += c })
        req.on('end', () => {
          this.requests.push({
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: body ? JSON.parse(body) : null
          })

          const respond = () => {
            res.writeHead(this.responseStatus, { 'Content-Type': 'application/json' })
            res.end(typeof this.responseBody === 'string' ? this.responseBody : JSON.stringify(this.responseBody))
          }

          if (this.delay > 0) setTimeout(respond, this.delay)
          else respond()
        })
      })
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port
        resolve()
      })
    })
  }

  get url () { return `http://127.0.0.1:${this.port}` }

  getRequests () { return this.requests }
  getLastRequest () { return this.requests[this.requests.length - 1] }
  clearRequests () { this.requests = [] }

  async stop () {
    if (this.server) {
      return new Promise(resolve => this.server.close(resolve))
    }
  }
}

describe('relay/openclaw-client sendToAgent (webhook)', () => {
  let mock

  before(async () => {
    mock = new MockHookServer()
    await mock.start()
  })

  after(async () => {
    await mock.stop()
  })

  it('sends a POST to /hooks/agent with correct auth header', async () => {
    mock.clearRequests()
    mock.responseStatus = 200

    await sendToAgent({
      gatewayUrl: mock.url,
      hookToken: 'test-token-123',
      agent: 'cta',
      mode: 'selected_text',
      text: 'Hello from test'
    })

    const req = mock.getLastRequest()
    assert.equal(req.method, 'POST')
    assert.equal(req.url, '/hooks/agent')
    assert.equal(req.headers.authorization, 'Bearer test-token-123')
    assert.equal(req.headers['content-type'], 'application/json')
  })

  it('sends the correct payload structure to the hook', async () => {
    mock.clearRequests()
    mock.responseStatus = 200

    await sendToAgent({
      gatewayUrl: mock.url,
      hookToken: 'tok',
      agent: 'capture',
      mode: 'text_url',
      text: 'Selected text',
      url: 'https://example.com',
      pageTitle: 'Test Page',
      channel: 'telegram'
    })

    const body = mock.getLastRequest().body
    assert.equal(body.agentId, 'capture')
    assert.equal(body.deliver, true)
    assert.equal(body.channel, 'telegram')
    assert.ok(body.message.includes('[capture:browser-extension]'))
    assert.ok(body.message.includes('Test Page'))
    assert.ok(body.message.includes('https://example.com'))
    assert.ok(body.message.includes('Selected text'))
  })

  it('includes sessionKey when conversationId is provided', async () => {
    mock.clearRequests()
    mock.responseStatus = 200

    await sendToAgent({
      gatewayUrl: mock.url,
      hookToken: 'tok',
      agent: 'cta',
      mode: 'page_url',
      url: 'https://example.com',
      sessionKey: 'hook:capture:conv-1'
    })

    const body = mock.getLastRequest().body
    assert.equal(body.sessionKey, 'hook:capture:conv-1')
  })

  it('rejects when gateway returns non-200 status', async () => {
    mock.responseStatus = 401
    mock.responseBody = JSON.stringify({ error: { message: 'Unauthorized' } })

    await assert.rejects(
      sendToAgent({
        gatewayUrl: mock.url,
        hookToken: 'bad-token',
        agent: 'cta',
        mode: 'selected_text',
        text: 'bad'
      }),
      /Unauthorized/
    )

    mock.responseStatus = 200
    mock.responseBody = '{}'
  })

  it('times out after the configured period', async () => {
    mock.delay = 500

    await assert.rejects(
      sendToAgent({
        gatewayUrl: mock.url,
        hookToken: 'tok',
        agent: 'cta',
        mode: 'selected_text',
        text: 'slow',
        timeoutMs: 50
      }),
      /timeout/i
    )

    mock.delay = 0
  })

  it('rejects on connection error', async () => {
    await assert.rejects(
      sendToAgent({
        gatewayUrl: 'http://127.0.0.1:1',
        hookToken: 'tok',
        agent: 'cta',
        mode: 'selected_text',
        text: 'unreachable',
        timeoutMs: 2000
      }),
      /connection error/i
    )
  })

  it('formats content correctly for all capture modes', () => {
    const textUrl = formatContent({
      mode: 'text_url',
      text: 'excerpt',
      url: 'https://example.com',
      pageTitle: 'Title'
    })
    assert.ok(textUrl.includes('[capture:browser-extension]'))
    assert.ok(textUrl.includes('Page: Title'))
    assert.ok(textUrl.includes('URL: https://example.com'))
    assert.ok(textUrl.includes('Text: excerpt'))

    const screenshot = formatContent({
      mode: 'screenshot',
      screenshot: 'base64data',
      relayPublicUrl: 'http://localhost:3847'
    })
    assert.ok(screenshot.includes('Screenshot: http://localhost:3847/captures/'))
  })
})
