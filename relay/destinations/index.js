'use strict'

/**
 * Destination adapters. Each module exports:
 *
 *   type                       adapter name used in config ("openclaw", ...)
 *   aliases?                   other accepted names
 *   envVars?                   env vars that override this adapter's config
 *   resolveConfig(cfg, {env})  -> resolved config; throws on bad config
 *   deliver(capture, cfg, ctx) -> Promise<{ ok, message }>; throws on failure
 *   needsPublicCaptures?       bool or fn(cfg): relay must serve /captures/
 *
 * `capture` is the normalized object from lib/capture.js. `ctx` is
 * { config, relayPublicUrl }.
 */
const ADAPTERS = [
  require('./openclaw'),
  require('./inbox'),
  require('./hermes')
]

const BY_NAME = new Map()
for (const adapter of ADAPTERS) {
  BY_NAME.set(adapter.type, adapter)
  for (const alias of adapter.aliases || []) BY_NAME.set(alias, adapter)
}

function getAdapter (type) {
  const adapter = BY_NAME.get(type)
  if (!adapter) {
    throw new Error(`Unknown destination type "${type}". Known: ${[...BY_NAME.keys()].join(', ')}`)
  }
  return adapter
}

/**
 * Build the active destination list from relay config. Throws if any entry is
 * invalid, so a misconfigured relay fails at startup, not on first capture.
 */
function buildDestinations (entries, { env = process.env } = {}) {
  const adapters = entries.map((entry) => {
    if (!entry || typeof entry.type !== 'string') {
      throw new Error('Each destination needs a "type"')
    }
    return getAdapter(entry.type)
  })

  // One env var can't say which of several same-type destinations it is for.
  for (const adapter of new Set(adapters)) {
    const set = (adapter.envVars || []).filter(name => env[name])
    if (set.length > 0 && adapters.filter(a => a === adapter).length > 1) {
      throw new Error(`${set.join(', ')} would override every "${adapter.type}" destination; unset it and configure each one in the config file`)
    }
  }

  const seen = new Map()
  return entries.map((entry, i) => {
    const adapter = adapters[i]
    const cfg = adapter.resolveConfig(entry, { env })
    const count = (seen.get(adapter.type) || 0) + 1
    seen.set(adapter.type, count)
    const name = entry.name || (count === 1 ? adapter.type : `${adapter.type}-${count}`)
    const needsPublicCaptures = typeof adapter.needsPublicCaptures === 'function'
      ? adapter.needsPublicCaptures(cfg)
      : Boolean(adapter.needsPublicCaptures)
    return { name, type: adapter.type, adapter, cfg, needsPublicCaptures }
  })
}

/**
 * Deliver one capture to every destination in parallel.
 * @returns {Promise<Array<{ name, type, ok, message?, error? }>>}
 */
async function deliverAll (destinations, capture, ctx) {
  return Promise.all(destinations.map(async (d) => {
    try {
      const res = await d.adapter.deliver(capture, d.cfg, ctx)
      return { name: d.name, type: d.type, ok: true, message: (res && res.message) || 'Delivered' }
    } catch (err) {
      return { name: d.name, type: d.type, ok: false, error: err.message }
    }
  }))
}

module.exports = { ADAPTERS, getAdapter, buildDestinations, deliverAll }
