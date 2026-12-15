#!/usr/bin/env node
'use strict'

/**
 * clop-inbox: a stdio MCP server that exposes the local Clop capture inbox.
 *
 *   Tools:      list_captures, get_capture, mark_done
 *   Resources:  clop://inbox, clop://capture/<id>
 *
 * It reads the folder the relay's inbox destination writes to: --dir, then
 * $CLOP_INBOX_DIR, then the inbox `dir` in the relay config (--config,
 * $CLOP_CONFIG, or relay/config.json), then ~/.clop/inbox.
 * No network access, no deps.
 *
 *   claude mcp add clop-inbox -- node /path/to/clop-capture/relay/mcp-server.js
 */

const readline = require('node:readline')
const { Inbox } = require('./lib/inbox')
const { formatAsText } = require('./lib/capture')
const { findInboxDir, expandHome } = require('./config')

const SERVER_INFO = { name: 'clop-inbox', version: '0.1.0' }
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const TEXT_PREVIEW = 280

const TOOLS = [
  {
    name: 'list_captures',
    description: 'List web captures sent from the Clop Capture browser extension, newest first. By default only captures not yet marked done.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['new', 'done', 'all'], description: 'Which captures to list (default "new")' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max captures to return (default 20)' }
      }
    }
  },
  {
    name: 'get_capture',
    description: 'Get one capture in full: page URL, title, the user\'s message, captured text, and the screenshot as an image.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Capture id from list_captures' },
        include_screenshot: { type: 'boolean', description: 'Return the screenshot as image content (default true)' }
      }
    }
  },
  {
    name: 'mark_done',
    description: 'Mark a capture as handled so it no longer shows in list_captures. The files stay on disk until the user deletes them.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'Capture id' } }
    }
  }
]

function summarize (rec) {
  const text = rec.text || ''
  return {
    id: rec.id,
    createdAt: rec.createdAt,
    status: rec.status,
    mode: rec.mode,
    url: rec.url || undefined,
    pageTitle: rec.pageTitle || undefined,
    prompt: rec.prompt || undefined,
    textPreview: text ? (text.length > TEXT_PREVIEW ? text.slice(0, TEXT_PREVIEW) + '…' : text) : undefined,
    hasScreenshot: Boolean(rec.screenshotFile)
  }
}

function textResult (value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return { content: [{ type: 'text', text }], isError }
}

class RpcError extends Error {
  constructor (code, message) {
    super(message)
    this.code = code
  }
}

function callTool (inbox, name, args = {}) {
  switch (name) {
  case 'list_captures': {
    const status = ['new', 'done', 'all'].includes(args.status) ? args.status : 'new'
    const limit = Math.min(Math.max(parseInt(args.limit, 10) || 20, 1), 100)
    const items = inbox.list({ status, limit }).map(summarize)
    if (items.length === 0) return textResult(status === 'new' ? 'Inbox is empty: no new captures.' : 'No captures.')
    return textResult(items)
  }
  case 'get_capture': {
    let rec
    try {
      rec = inbox.get(args.id)
    } catch (err) {
      return textResult(err.message, true)
    }
    if (!rec) return textResult(`No capture with id ${args.id}`, true)
    const screenshotPath = inbox.screenshotPath(rec)
    const content = [{
      type: 'text',
      text: formatAsText(rec, { screenshotRef: screenshotPath || undefined }) +
        `\nCaptured: ${rec.createdAt}\nStatus: ${rec.status}\nId: ${rec.id}`
    }]
    if (args.include_screenshot !== false) {
      const data = inbox.readScreenshot(rec)
      if (data) content.push({ type: 'image', data, mimeType: rec.screenshotMime || 'image/jpeg' })
    }
    return { content, isError: false }
  }
  case 'mark_done': {
    let rec
    try {
      rec = inbox.markDone(args.id)
    } catch (err) {
      return textResult(err.message, true)
    }
    if (!rec) return textResult(`No capture with id ${args.id}`, true)
    return textResult(`Marked ${rec.id} as done.`)
  }
  default:
    throw new RpcError(-32602, `Unknown tool: ${name}`)
  }
}

function listResources (inbox) {
  const resources = [{
    uri: 'clop://inbox',
    name: 'Clop inbox',
    description: 'New (unhandled) captures, as JSON',
    mimeType: 'application/json'
  }]
  for (const rec of inbox.list({ status: 'new', limit: 50 })) {
    resources.push({
      uri: `clop://capture/${rec.id}`,
      name: rec.pageTitle || rec.url || rec.id,
      description: `${rec.mode} capture from ${rec.createdAt}`,
      mimeType: 'application/json'
    })
  }
  return { resources }
}

function readResource (inbox, uri) {
  if (uri === 'clop://inbox') {
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(inbox.list({ status: 'new', limit: 100 }).map(summarize), null, 2) }] }
  }
  const m = /^clop:\/\/capture\/([0-9a-f-]+)$/.exec(uri || '')
  if (m) {
    const rec = inbox.get(m[1])
    if (!rec) throw new RpcError(-32002, `Resource not found: ${uri}`)
    const contents = [{ uri, mimeType: 'application/json', text: JSON.stringify(rec, null, 2) }]
    const data = inbox.readScreenshot(rec)
    if (data) contents.push({ uri: `${uri}/screenshot`, mimeType: rec.screenshotMime || 'image/jpeg', blob: data })
    return { contents }
  }
  throw new RpcError(-32002, `Resource not found: ${uri}`)
}

/**
 * Handle one JSON-RPC message. Returns the response object, or null for
 * notifications.
 */
function handleMessage (inbox, msg) {
  const isRequest = msg && msg.id !== undefined && msg.id !== null
  try {
    let result
    switch (msg && msg.method) {
    case 'initialize': {
      const requested = msg.params && msg.params.protocolVersion
      result = {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: SERVER_INFO,
        instructions: 'Captures the user sent from their browser with Clop Capture. Use list_captures to see new ones, get_capture to read one (with screenshot), and mark_done once handled.'
      }
      break
    }
    case 'ping':
      result = {}
      break
    case 'tools/list':
      result = { tools: TOOLS }
      break
    case 'tools/call':
      result = callTool(inbox, msg.params && msg.params.name, (msg.params && msg.params.arguments) || {})
      break
    case 'resources/list':
      result = listResources(inbox)
      break
    case 'resources/templates/list':
      result = { resourceTemplates: [{ uriTemplate: 'clop://capture/{id}', name: 'Clop capture', mimeType: 'application/json' }] }
      break
    case 'resources/read':
      result = readResource(inbox, msg.params && msg.params.uri)
      break
    default:
      if (!isRequest) return null // notifications/initialized etc.
      throw new RpcError(-32601, `Method not found: ${msg && msg.method}`)
    }
    return isRequest ? { jsonrpc: '2.0', id: msg.id, result } : null
  } catch (err) {
    if (!isRequest) return null
    return { jsonrpc: '2.0', id: msg.id, error: { code: err.code || -32603, message: err.message } }
  }
}

function serve ({ input = process.stdin, output = process.stdout, dir } = {}) {
  const inbox = new Inbox(dir || findInboxDir())
  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
      return
    }
    const messages = Array.isArray(msg) ? msg : [msg]
    for (const m of messages) {
      const res = handleMessage(inbox, m)
      if (res) output.write(JSON.stringify(res) + '\n')
    }
  })
  return rl
}

module.exports = { handleMessage, serve, TOOLS }

if (require.main === module) {
  const flag = (name) => {
    const i = process.argv.indexOf(name)
    if (i === -1) return undefined
    if (!process.argv[i + 1]) throw new Error(`${name} needs a path`)
    return expandHome(process.argv[i + 1])
  }
  try {
    serve({ dir: flag('--dir') || findInboxDir({ configPath: flag('--config') }) })
  } catch (err) {
    console.error(`clop-inbox: ${err.message}`)
    process.exit(1)
  }
}
