'use strict'

const path = require('node:path')
const { sendToAgent } = require('../openclaw-client')

/**
 * OpenClaw: POST to the gateway's /hooks/agent endpoint (same behavior as
 * before destinations existed). Screenshots are saved under
 * <dataDir>/captures and linked through the relay's public URL.
 */
module.exports = {
  type: 'openclaw',
  envVars: ['CLOP_OPENCLAW_GATEWAY', 'CLOP_OPENCLAW_HOOK_TOKEN', 'CLOP_OPENCLAW_AGENT'],
  needsPublicCaptures: true,

  resolveConfig (cfg, { env = process.env } = {}) {
    const out = {
      gateway: env.CLOP_OPENCLAW_GATEWAY || cfg.gateway || 'http://127.0.0.1:18789',
      hookToken: env.CLOP_OPENCLAW_HOOK_TOKEN || cfg.hookToken,
      agent: env.CLOP_OPENCLAW_AGENT || cfg.agent,
      channel: cfg.channel || 'last',
      to: cfg.to,
      timeoutMs: cfg.timeoutMs || 30000
    }
    if (!out.hookToken || out.hookToken === 'YOUR_HOOK_TOKEN_HERE') {
      throw new Error('openclaw: hookToken is required (hooks.token from openclaw.json)')
    }
    if (!out.agent) {
      throw new Error('openclaw: agent is required (the OpenClaw agent ID to route captures to)')
    }
    return out
  },

  async deliver (capture, cfg, ctx) {
    const result = await sendToAgent({
      gatewayUrl: cfg.gateway.replace(/^ws/, 'http'),
      hookToken: cfg.hookToken,
      agent: cfg.agent,
      mode: capture.mode,
      text: capture.text,
      url: capture.url,
      pageTitle: capture.pageTitle,
      screenshot: capture.screenshot ? capture.screenshot.base64 : undefined,
      prompt: capture.prompt,
      relayPublicUrl: ctx.relayPublicUrl,
      capturesDir: path.join(ctx.config.dataDir, 'captures'),
      sessionKey: capture.conversationId ? `hook:capture:${capture.conversationId}` : undefined,
      channel: cfg.channel,
      to: cfg.to,
      timeoutMs: cfg.timeoutMs
    })
    return { ok: true, message: result.message || 'Capture delivered' }
  }
}
