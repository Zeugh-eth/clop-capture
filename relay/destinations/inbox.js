'use strict'

const { Inbox } = require('../lib/inbox')
const { defaultInboxDir, expandHome, INBOX_TYPES } = require('../config')

/**
 * Local inbox: writes each capture to a folder on disk. The clop-inbox MCP
 * server (relay/mcp-server.js) reads the same folder, so Claude Code, Codex,
 * Hermes or any other MCP client can pull captures as tools.
 *
 * Aliases: "claude-code", "mcp".
 */
module.exports = {
  type: 'inbox',
  aliases: INBOX_TYPES.filter(t => t !== 'inbox'),
  envVars: ['CLOP_INBOX_DIR'],

  resolveConfig (cfg, { env = process.env } = {}) {
    return { dir: (!env.CLOP_INBOX_DIR && expandHome(cfg.dir)) || defaultInboxDir(env) }
  },

  async deliver (capture, cfg) {
    const inbox = new Inbox(cfg.dir)
    inbox.add(capture)
    return { ok: true, message: 'Saved to inbox', id: capture.id }
  }
}
