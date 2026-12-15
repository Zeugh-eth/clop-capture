'use strict'

const crypto = require('node:crypto')
const path = require('node:path')
const { formatAsText } = require('../lib/capture')
const { saveScreenshot } = require('../lib/screenshots')

/**
 * Hermes Agent: POST to the Hermes gateway's webhook adapter
 * (`platforms.webhook`, default port 8644) at /webhooks/<route>, signed with
 * the generic V2 scheme Hermes verifies:
 *
 *   X-Webhook-Timestamp:    unix seconds
 *   X-Webhook-Signature-V2: hex HMAC-SHA256(secret, "<timestamp>.<raw body>")
 *
 * The body carries `text` (the capture rendered as plain text, ready to use as
 * the route prompt via `--prompt "{text}"`) plus the structured fields.
 * Screenshots are not inlined (Hermes caps bodies at 1 MB); when the relay has
 * a public URL they are linked like the OpenClaw destination does.
 *
 * Hermes can also read captures by pull, through the inbox destination plus
 * the clop-inbox MCP server in ~/.hermes/config.yaml (see README).
 */
function sign (secret, timestamp, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
}

module.exports = {
  type: 'hermes',
  envVars: ['CLOP_HERMES_URL', 'CLOP_HERMES_ROUTE', 'CLOP_HERMES_SECRET'],
  sign,

  resolveConfig (cfg, { env = process.env } = {}) {
    const out = {
      url: (env.CLOP_HERMES_URL || cfg.url || 'http://127.0.0.1:8644').replace(/\/+$/, ''),
      route: env.CLOP_HERMES_ROUTE || cfg.route || 'clop',
      secret: env.CLOP_HERMES_SECRET || cfg.secret,
      eventType: cfg.eventType || 'clop_capture',
      timeoutMs: cfg.timeoutMs || 30000,
      linkScreenshots: cfg.linkScreenshots !== false
    }
    if (!out.secret || out.secret === 'YOUR_WEBHOOK_SECRET_HERE') {
      throw new Error('hermes: secret is required (the webhook route secret from `hermes webhook subscribe`)')
    }
    if (!/^[\w.-]+$/.test(out.route)) {
      throw new Error('hermes: route must be a simple name (letters, digits, - _ .)')
    }
    return out
  },

  needsPublicCaptures (cfg) {
    return cfg.linkScreenshots !== false
  },

  async deliver (capture, cfg, ctx) {
    let screenshotUrl
    if (capture.screenshot && cfg.linkScreenshots && ctx.relayPublicUrl) {
      const filename = saveScreenshot(path.join(ctx.config.dataDir, 'captures'), capture.screenshot.base64)
      screenshotUrl = `${ctx.relayPublicUrl}/captures/${filename}`
    }

    const payload = {
      event_type: cfg.eventType,
      id: capture.id,
      createdAt: capture.createdAt,
      mode: capture.mode,
      url: capture.url,
      pageTitle: capture.pageTitle,
      prompt: capture.prompt,
      captureText: capture.text,
      conversationId: capture.conversationId || undefined,
      hasScreenshot: Boolean(capture.screenshot),
      screenshotUrl,
      text: formatAsText(capture, { screenshotRef: screenshotUrl })
    }
    const rawBody = JSON.stringify(payload)
    const timestamp = String(Math.floor(Date.now() / 1000))

    const response = await fetch(`${cfg.url}/webhooks/${encodeURIComponent(cfg.route)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Timestamp': timestamp,
        'X-Webhook-Signature-V2': sign(cfg.secret, timestamp, rawBody)
      },
      body: rawBody,
      signal: AbortSignal.timeout(cfg.timeoutMs)
    }).catch((err) => {
      throw new Error(`Hermes connection error: ${err.message}`)
    })

    const data = await response.json().catch(() => ({}))
    if (response.status === 200 || response.status === 202) {
      return { ok: true, message: `Hermes ${data.status || 'accepted'}` }
    }
    throw new Error(`Hermes returned ${response.status}${data.error ? ': ' + data.error : ''}`)
  }
}
