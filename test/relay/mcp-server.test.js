'use strict'

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { spawn } = require('node:child_process')

const { Inbox } = require('../../relay/lib/inbox')
const { normalizeCapture } = require('../../relay/lib/capture')
const { validPayloads, smallScreenshot } = require('../fixtures/payloads/samples')

/** Talk to relay/mcp-server.js over stdio, as Claude Code / Codex would. */
class McpClient {
  constructor (inboxDir) {
    this.child = spawn(process.execPath, [path.join(__dirname, '../../relay/mcp-server.js')], {
      env: { ...process.env, CLOP_INBOX_DIR: inboxDir },
      stdio: ['pipe', 'pipe', 'inherit']
    })
    this.pending = new Map()
    this.nextId = 1
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line)
      const p = this.pending.get(msg.id)
      if (p) { this.pending.delete(msg.id); p(msg) }
    })
  }

  request (method, params) {
    const id = this.nextId++
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  notify (method, params) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  async close () {
    this.child.stdin.end()
    await new Promise(resolve => this.child.once('exit', resolve))
  }
}

describe('clop-inbox MCP server (stdio)', () => {
  let dir
  let client
  let inbox
  let shotId
  let textId

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clop-mcp-'))
    inbox = new Inbox(dir)
    const a = normalizeCapture({ ...validPayloads.text_url, prompt: 'remember this' }, { now: Date.parse('2026-01-01T00:00:00Z') })
    const b = normalizeCapture(validPayloads.screenshot, { now: Date.parse('2026-01-02T00:00:00Z') })
    inbox.add(a)
    inbox.add(b)
    textId = a.id
    shotId = b.id
    client = new McpClient(dir)
  })

  after(async () => {
    await client.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('initializes with tools and resources capabilities', async () => {
    const res = await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    assert.equal(res.result.protocolVersion, '2025-06-18')
    assert.equal(res.result.serverInfo.name, 'clop-inbox')
    assert.ok(res.result.capabilities.tools)
    assert.ok(res.result.capabilities.resources)
    client.notify('notifications/initialized')
  })

  it('lists the three tools', async () => {
    const res = await client.request('tools/list', {})
    assert.deepEqual(res.result.tools.map(t => t.name), ['list_captures', 'get_capture', 'mark_done'])
  })

  it('list_captures returns new captures newest first', async () => {
    const res = await client.request('tools/call', { name: 'list_captures', arguments: {} })
    const items = JSON.parse(res.result.content[0].text)
    assert.deepEqual(items.map(i => i.id), [shotId, textId])
    assert.equal(items[0].hasScreenshot, true)
    assert.equal(items[1].prompt, 'remember this')
  })

  it('get_capture returns text plus the screenshot as image content', async () => {
    const res = await client.request('tools/call', { name: 'get_capture', arguments: { id: shotId } })
    const [text, image] = res.result.content
    assert.equal(text.type, 'text')
    assert.match(text.text, /Mode: screenshot/)
    assert.equal(image.type, 'image')
    assert.equal(image.mimeType, 'image/jpeg')
    assert.equal(image.data, smallScreenshot.replace(/^data:image\/\w+;base64,/, ''))
  })

  it('mark_done hides a capture from the default list', async () => {
    const done = await client.request('tools/call', { name: 'mark_done', arguments: { id: textId } })
    assert.equal(done.result.isError, false)
    const res = await client.request('tools/call', { name: 'list_captures', arguments: {} })
    assert.deepEqual(JSON.parse(res.result.content[0].text).map(i => i.id), [shotId])
    const all = await client.request('tools/call', { name: 'list_captures', arguments: { status: 'done' } })
    assert.deepEqual(JSON.parse(all.result.content[0].text).map(i => i.id), [textId])
  })

  it('rejects ids that are not capture ids (no path traversal)', async () => {
    const res = await client.request('tools/call', { name: 'get_capture', arguments: { id: '../../etc/passwd' } })
    assert.equal(res.result.isError, true)
    assert.match(res.result.content[0].text, /Invalid capture id/)
  })

  it('exposes clop://inbox and per-capture resources', async () => {
    const list = await client.request('resources/list', {})
    const uris = list.result.resources.map(r => r.uri)
    assert.ok(uris.includes('clop://inbox'))
    assert.ok(uris.includes(`clop://capture/${shotId}`))
    const read = await client.request('resources/read', { uri: `clop://capture/${shotId}` })
    assert.equal(JSON.parse(read.result.contents[0].text).id, shotId)
    assert.equal(read.result.contents[1].mimeType, 'image/jpeg')
  })

  it('answers unknown methods with a JSON-RPC error', async () => {
    const res = await client.request('nope/nope', {})
    assert.equal(res.error.code, -32601)
  })
})
