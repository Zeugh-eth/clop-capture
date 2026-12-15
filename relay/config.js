'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const exampleConfigPath = path.join(__dirname, 'config.example.json')
const defaultConfigPath = path.join(__dirname, 'config.json')

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

function isLoopbackHost (host) {
  return LOOPBACK_HOSTS.has(String(host || '').toLowerCase())
}

function expandHome (p) {
  if (typeof p !== 'string' || p === '') return p
  if (p === '~') return os.homedir()
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return p
}

function defaultInboxDir (env = process.env) {
  return expandHome(env.CLOP_INBOX_DIR) || path.join(os.homedir(), '.clop', 'inbox')
}

function readJsonFile (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`Failed to read ${path.basename(filePath)}: ${error.message}`)
  }
}

function resolveConfigPath (env = process.env) {
  return expandHome(env.CLOP_CONFIG) || defaultConfigPath
}

/**
 * Turn the legacy top-level OpenClaw fields into a destination entry.
 * Configs written before destinations existed keep working unchanged.
 */
function legacyOpenclawDestination (cfg) {
  return {
    type: 'openclaw',
    gateway: cfg.openclawGateway,
    hookToken: cfg.openclawHookToken,
    // Pre-destinations relays defaulted to 'cta'; keep that for old configs only.
    agent: cfg.openclawAgent || 'cta',
    channel: cfg.deliveryChannel
  }
}

/**
 * Apply CLOP_* environment overrides. CLOP_DESTINATIONS is a comma list of
 * adapter types (e.g. "inbox,openclaw"); for each type the matching entry from
 * the config file is reused, otherwise an entry with defaults is created.
 */
function applyEnv (config, env) {
  const out = { ...config }
  if (env.CLOP_MODE) out.mode = env.CLOP_MODE
  if (env.CLOP_HOST) out.host = env.CLOP_HOST
  if (env.CLOP_PORT) out.port = parseInt(env.CLOP_PORT, 10)
  if (env.CLOP_PUBLIC_URL) out.publicUrl = env.CLOP_PUBLIC_URL
  if (env.CLOP_DATA_DIR) out.dataDir = env.CLOP_DATA_DIR

  if (env.CLOP_DESTINATIONS) {
    const types = env.CLOP_DESTINATIONS.split(',').map(s => s.trim()).filter(Boolean)
    const existing = Array.isArray(out.destinations) ? out.destinations : []
    out.destinations = types.map(type => existing.find(d => d && d.type === type) || { type })
  }
  return out
}

function normalizeConfig (config) {
  const out = { ...config }

  if (!out.mode) {
    // No explicit mode: a loopback bind means local, anything else means remote.
    out.mode = isLoopbackHost(out.host || '127.0.0.1') ? 'local' : 'remote'
  }
  if (!out.host) {
    out.host = out.mode === 'local' ? '127.0.0.1' : '0.0.0.0'
  }
  if (typeof out.requireEncryption !== 'boolean') {
    // Remote relays only accept encrypted captures. Local relays accept both,
    // because traffic never leaves the machine. Signatures are always checked.
    out.requireEncryption = out.mode === 'remote'
  }
  out.dataDir = expandHome(out.dataDir) || __dirname
  out.destinations = (out.destinations || []).map(d => ({ ...d }))
  for (const d of out.destinations) {
    if (d && typeof d.dir === 'string') d.dir = expandHome(d.dir)
  }
  return out
}

function validateConfig (config) {
  const errors = []

  if (!Number.isInteger(config.port) || config.port <= 0) {
    errors.push('port must be a positive integer')
  }
  if (!Array.isArray(config.allowedPublicKeys)) {
    errors.push('allowedPublicKeys must be an array')
  }
  if (config.mode !== 'local' && config.mode !== 'remote') {
    errors.push('mode must be "local" or "remote"')
  }
  if (config.mode === 'local' && !isLoopbackHost(config.host)) {
    errors.push(`local mode only binds to 127.0.0.1/localhost/::1 (got host "${config.host}"); use mode "remote" to listen on other interfaces`)
  }
  if (!Array.isArray(config.destinations) || config.destinations.length === 0) {
    errors.push('destinations must be a non-empty array (e.g. [{ "type": "inbox" }])')
  }

  return errors
}

/**
 * Load relay config: config.example.json defaults, then the user config file
 * (relay/config.json or $CLOP_CONFIG), then CLOP_* env overrides.
 * Throws on invalid config.
 */
function loadConfig ({ env = process.env, configPath = resolveConfigPath(env), overrides } = {}) {
  const defaults = readJsonFile(exampleConfigPath)
  let user = {}
  if (overrides) {
    user = overrides
  } else if (fs.existsSync(configPath)) {
    user = readJsonFile(configPath)
  }

  let merged = { ...defaults, ...user }
  if (!user.destinations && user.openclawGateway) {
    merged.destinations = [legacyOpenclawDestination(user)]
  }
  if (!user.mode && user.host && !isLoopbackHost(user.host)) {
    merged.mode = 'remote'
  }

  merged = normalizeConfig(applyEnv(merged, env))
  merged.configPath = configPath

  const errors = validateConfig(merged)
  if (errors.length > 0) {
    const err = new Error(`Invalid relay config (${path.basename(configPath)}):\n- ${errors.join('\n- ')}`)
    err.errors = errors
    throw err
  }
  return merged
}

module.exports = {
  loadConfig,
  validateConfig,
  isLoopbackHost,
  expandHome,
  defaultInboxDir,
  resolveConfigPath
}
