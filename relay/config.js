'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const exampleConfigPath = path.join(__dirname, 'config.example.json')
const defaultConfigPath = path.join(__dirname, 'config.json')

const INBOX_TYPES = ['inbox', 'claude-code', 'mcp']
const LEGACY_OPENCLAW_FIELDS = ['openclawGateway', 'openclawHookToken', 'openclawAgent', 'deliveryChannel']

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
  const dir = expandHome(env.CLOP_INBOX_DIR)
  if (dir && !path.isAbsolute(dir)) {
    // The relay and the MCP server run from different folders, so a relative
    // path would point each of them at a different inbox.
    throw new Error(`CLOP_INBOX_DIR must be an absolute path (got "${dir}")`)
  }
  return dir || path.join(os.homedir(), '.clop', 'inbox')
}

function sameType (a, b) {
  return a === b || (INBOX_TYPES.includes(a) && INBOX_TYPES.includes(b))
}

/**
 * The destinations that are actually on: CLOP_DESTINATIONS picks entries from
 * the config file by type (exact type first, then alias), or creates one with
 * defaults. Only call this when CLOP_DESTINATIONS is set.
 */
function selectDestinations (destinations, env) {
  const existing = Array.isArray(destinations) ? destinations : []
  const types = env.CLOP_DESTINATIONS.split(',').map(s => s.trim()).filter(Boolean)
  return types.map(type => existing.find(d => d && d.type === type) ||
    existing.find(d => d && sameType(d.type, type)) || { type })
}

/** A relative inbox dir is relative to the config file, not to whoever reads it. */
function resolveInboxDir (dir, configPath) {
  return path.resolve(path.dirname(configPath), expandHome(dir))
}

/**
 * Find the inbox the relay writes to, for readers such as the MCP server:
 * CLOP_INBOX_DIR, then the inbox destination's `dir` in the relay config,
 * then the default. Throws instead of guessing when that is ambiguous.
 */
function findInboxDir ({ env = process.env, configPath } = {}) {
  if (env.CLOP_INBOX_DIR) return defaultInboxDir(env)

  const explicit = configPath || env.CLOP_CONFIG
  const file = explicit ? expandHome(explicit) : defaultConfigPath
  if (!fs.existsSync(file)) {
    if (explicit) throw new Error(`Relay config not found: ${file}`)
    return defaultInboxDir(env)
  }

  const { destinations } = readJsonFile(file)
  const onlyInboxes = (list) => (Array.isArray(list) ? list : []).filter(d => d && INBOX_TYPES.includes(d.type))
  let inboxes = env.CLOP_DESTINATIONS ? onlyInboxes(selectDestinations(destinations, env)) : []
  // With no inbox switched on, earlier captures are still in the configured one.
  if (inboxes.length === 0) inboxes = onlyInboxes(destinations)
  const dirs = new Set(inboxes.map(d => d.dir ? resolveInboxDir(d.dir, file) : defaultInboxDir(env)))
  if (dirs.size > 1) {
    throw new Error(`The relay config has several inboxes; choose one with --dir: ${[...dirs].join(', ')}`)
  }
  return dirs.size === 1 ? [...dirs][0] : defaultInboxDir(env)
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

function isLegacyConfig (user) {
  return !user.destinations && LEGACY_OPENCLAW_FIELDS.some(field => user[field] !== undefined)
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
    // The old config.example.json supplied "main" when this was left out.
    agent: cfg.openclawAgent || 'main',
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

  if (env.CLOP_DESTINATIONS) out.destinations = selectDestinations(out.destinations, env)
  return out
}

function normalizeConfig (config, configPath) {
  const out = { ...config }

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
    if (typeof d.dir === 'string' && d.dir !== '') d.dir = resolveInboxDir(d.dir, configPath)
  }
  return out
}

/**
 * Pick local or remote: explicit mode first, then the bind address. A config
 * from before modes existed used to listen on 0.0.0.0 when it named no host.
 * Neither choice is safe to make silently for it (local makes a VPS relay
 * unreachable, remote exposes it), so ask.
 */
function resolveMode (user, env, defaultMode) {
  const mode = env.CLOP_MODE || user.mode
  if (mode) return mode
  const host = env.CLOP_HOST || user.host
  if (host) return isLoopbackHost(host) ? 'local' : 'remote'
  if (isLegacyConfig(user)) {
    throw new Error([
      'This relay config is from before local/remote modes and sets neither "mode" nor "host".',
      'It used to listen on 0.0.0.0; the default is now 127.0.0.1. Add one of these to the config file and restart:',
      '  "mode": "remote"   relay on a server: listens on 0.0.0.0 as before, and requires encrypted captures (update the extension too)',
      '  "mode": "local"    browser and relay on the same computer: listens on 127.0.0.1 only',
      'You can also set CLOP_MODE or pass --remote / --local.'
    ].join('\n'))
  }
  return defaultMode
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
  if (isLegacyConfig(user)) {
    merged.destinations = [legacyOpenclawDestination(user)]
  }
  merged.mode = resolveMode(user, env, defaults.mode)

  merged = normalizeConfig(applyEnv(merged, env), configPath)
  // No file to re-read the allowlist from when the config was passed in.
  merged.configPath = overrides ? null : configPath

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
  findInboxDir,
  INBOX_TYPES,
  resolveConfigPath
}
