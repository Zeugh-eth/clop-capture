'use strict'

const http = require('node:http')
const https = require('node:https')
const path = require('node:path')
const { saveScreenshot } = require('./lib/screenshots')

const CAPTURES_DIR = path.join(__dirname, 'captures')

function formatContent ({ mode, text, url, pageTitle, screenshot, prompt, relayPublicUrl, capturesDir = CAPTURES_DIR }) {
  let content = '[capture:browser-extension]'

  if (url) {
    content += `\nURL: ${url}`
  }

  if (pageTitle) {
    content += `\nPage: ${pageTitle}`
  }

  if (prompt) {
    content += `\nMessage: ${prompt}`
  }

  if (text) {
    content += `\nText: ${text}`
  }

  if (screenshot) {
    const filename = saveScreenshot(capturesDir, screenshot)
    const screenshotUrl = `${relayPublicUrl}/captures/${filename}`
    content += `\nScreenshot: ${screenshotUrl}`
  }

  content += `\nMode: ${mode}`

  return content
}

/**
 * Send a capture to OpenClaw via the webhook /hooks/agent endpoint.
 *
 * @param {object} opts
 * @param {string} opts.gatewayUrl - Base URL of the OpenClaw gateway (e.g. http://127.0.0.1:18789)
 * @param {string} opts.hookToken - The hooks.token from openclaw.json
 * @param {string} opts.agent - Agent ID to route to (e.g. 'cta' or 'capture')
 * @param {string} opts.mode - Capture mode
 * @param {string} [opts.text] - Captured text
 * @param {string} [opts.url] - Page URL
 * @param {string} [opts.pageTitle] - Page title
 * @param {string} [opts.screenshot] - Base64 screenshot
 * @param {string} [opts.sessionKey] - Session key for continuity
 * @param {string} [opts.channel] - Delivery channel (default: 'last')
 * @param {string} [opts.to] - Delivery target
 * @param {number} [opts.timeoutMs] - Request timeout (default: 30000)
 * @returns {Promise<{ok: boolean, message?: string, error?: string}>}
 */
function sendToAgent (opts) {
  const {
    gatewayUrl,
    hookToken,
    agent,
    mode,
    text,
    url,
    pageTitle,
    screenshot,
    prompt,
    sessionKey,
    relayPublicUrl = '',
    channel = 'last',
    to,
    capturesDir,
    timeoutMs = 30000
  } = opts

  const content = formatContent({ mode, text, url, pageTitle, screenshot, prompt, relayPublicUrl, capturesDir })

  const hookPayload = {
    message: content,
    agentId: agent,
    deliver: true,
    channel
  }

  if (sessionKey) hookPayload.sessionKey = sessionKey
  if (to) hookPayload.to = to

  const body = JSON.stringify(hookPayload)

  // Parse the gateway URL to construct the hooks endpoint
  const baseUrl = gatewayUrl.replace(/\/+$/, '').replace(/^ws/, 'http')
  const parsed = new URL(baseUrl + '/hooks/agent')
  const isHttps = parsed.protocol === 'https:'
  const transport = isHttps ? https : http

  return new Promise((resolve, reject) => {
    const req = transport.request({
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Authorization: `Bearer ${hookToken}`
      }
    }, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        if (res.statusCode === 200) {
          resolve({ ok: true, message: 'Capture delivered' })
        } else {
          let error = `Gateway returned ${res.statusCode}`
          try {
            const parsed = JSON.parse(data)
            error = parsed.error?.message || parsed.error || error
          } catch {}
          reject(new Error(error))
        }
      })
    })

    req.on('error', (e) => reject(new Error(`Gateway connection error: ${e.message}`)))
    req.setTimeout(timeoutMs, () => {
      req.destroy()
      reject(new Error(`Gateway timeout after ${timeoutMs}ms`))
    })

    req.write(body)
    req.end()
  })
}

module.exports = { sendToAgent, formatContent }
